import { AGENT_UPDATE_MARK } from "@alchemy/infra/azure-agent-update";
import {
	ARM_BASE_URL,
	type ArmClient,
	type ArmCredentials,
	ArmError,
	type ArmMethod,
	type ArmRequest,
	createArmClient,
	LOGIN_BASE_URL,
} from "../nodes/arm-client";
import { armErrorResponse, describeCall, json } from "./fake-arm-calls";

/**
 * Azure faked at the HTTP boundary: `fetch` answers the Entra token
 * endpoint and the ARM REST calls AzureVms makes, the way Azure does,
 * from an in-memory resource group (PUT creates or replaces, PATCH
 * merges, POST runs a VM action, DELETE removes, 404 for what is not
 * there). A VM PUT also makes its OS disk (a disk PATCH refuses a shrink,
 * and a resize while the VM is not deallocated); a VM DELETE takes with it
 * exactly what the VM's `deleteOption: Delete` settings name: its NIC, its
 * OS disk and the NIC's public IP. `client()` is the real ARM client
 * (arm-client.ts) on top of it, so the code from AzureVms down to the
 * HTTP requests is the production code.
 *
 * The fake's service principal has rights on its one resource group only,
 * as the operator's has: the group itself can be read (its tags carry the
 * cost guard's state, {@link FakeArm.groupTags}), and every call outside
 * it, or a write of the group itself, answers 403 and is kept in
 * {@link FakeArm.outOfScope}, so a test can assert that none was sent.
 *
 * The unit tests use it on Azure's own hosts (no `baseUrl`, `fetch`
 * passed to the client). `bun run dev:fake-azure` (./fake-azure.ts)
 * serves it on one loopback origin, which the server reaches through
 * `AZURE_DEV_ARM_URL`: the Entra token path and the ARM paths are told
 * apart by their path there.
 */

/** The service principal and resource group the fake answers for. */
export interface FakeArmAccount extends ArmCredentials {
	resourceGroup: string;
	subscriptionId: string;
}

export interface FakeArmOptions {
	/** One origin for Entra and ARM (the dev server); absent = Azure's hosts. */
	baseUrl?: string;
}

export type FakeArmResource = Record<string, unknown> & {
	properties?: Record<string, unknown>;
};

export const VM_SEGMENT = "/providers/Microsoft.Compute/virtualMachines/";
const VM_ACTIONS: Record<string, string> = {
	deallocate: "deallocated",
	powerOff: "stopped",
	restart: "running",
	start: "running",
};
const TOKEN_PATH = /^\/[^/]+\/oauth2\/v2\.0\/token$/;

/** The one `$filter` the resource list is asked with. */
const TAG_FILTER = /^tagName eq '([^']+)' and tagValue eq '([^']*)'$/;

/** The bearer token the fake Entra endpoint hands out. */
export const FAKE_ARM_BEARER = "fake-bearer-token-0123456789";
const OPERATIONS_PATH = "/fake-operations/";

export class FakeArm {
	/** The ARM calls (token requests and operation polls left out). */
	readonly calls: ArmRequest[] = [];
	readonly resources = new Map<string, FakeArmResource>();
	readonly powerStates = new Map<string, string>();
	/** Authorization headers the ARM calls carried. */
	readonly authorizations: string[] = [];
	tokenRequests = 0;
	/** Public IPv4 ARM assigns to the next public IP created. */
	nextIpv4 = "20.40.60.80";
	/** Return an error to make a call fail (after it is recorded). */
	failWith: ((request: ArmRequest) => Error | null) | null = null;
	/** What a Run Command script prints on a VM; it runs only on a running one. */
	runScript: (script: string) => string = () => `${AGENT_UPDATE_MARK} updated`;
	/** Answer writes as long-running operations (202 and a status URL polled twice). */
	asyncOperations = false;
	/** Answer the token request with this status and body instead. */
	tokenFailure: { body: unknown; status: number } | null = null;
	/** Called after every write that changed the resource group. */
	onChange: (() => void) | null = null;
	/** Tags of the resource group itself (the cost guard's state lives here). */
	groupTags: Record<string, string> = {};
	/** False: the resource group is gone, every call in it answers 404 `ResourceGroupNotFound`. */
	groupExists = true;
	/** Calls outside the resource group, and writes of the group itself (each answered 403). */
	readonly outOfScope: ArmRequest[] = [];
	private readonly operations = new Map<string, number>();
	private readonly outputs = new Map<string, unknown>();
	private readonly account: FakeArmAccount;
	private readonly armBase: string;
	private readonly loginBase: string;
	private readonly groupPath: string;

	constructor(account: FakeArmAccount, options: FakeArmOptions = {}) {
		this.account = account;
		this.armBase = options.baseUrl ?? ARM_BASE_URL;
		this.loginBase = options.baseUrl ?? LOGIN_BASE_URL;
		this.groupPath = `/subscriptions/${account.subscriptionId}/resourceGroups/${account.resourceGroup}`;
	}

	/** The real ARM client of the account's service principal, over this fake. */
	client(): ArmClient {
		return createArmClient({
			clientId: this.account.clientId,
			clientSecret: this.account.clientSecret,
			fetch: this.fetch as typeof fetch,
			sleep: () => Promise.resolve(),
			tenantId: this.account.tenantId,
			...(this.armBase === ARM_BASE_URL ? {} : { baseUrl: this.armBase }),
		});
	}

	/** The calls in their short form ({@link describeCall}). */
	log(): string[] {
		return this.calls.map(describeCall);
	}

	/** The calls that change something (everything but GET), in their short form. */
	writes(): string[] {
		return this.calls.filter((call) => call.method !== "GET").map(describeCall);
	}

	/** Whether `path` is the resource group or inside it (names compare case-insensitively, as in ARM). */
	private inGroup(path: string): boolean {
		const lower = path.toLowerCase();
		const group = this.groupPath.toLowerCase();
		return lower === group || lower.startsWith(`${group}/`);
	}

	/** The body a PUT sent to a path ending in `suffix`. */
	resource(suffix: string): FakeArmResource | undefined {
		for (const [path, resource] of this.resources) {
			if (path.endsWith(suffix)) {
				return resource;
			}
		}
		return undefined;
	}

	fetch = (
		input: Request | string | URL,
		init: RequestInit = {}
	): Promise<Response> => {
		try {
			return Promise.resolve(this.http(input, init));
		} catch (error) {
			return Promise.reject(error);
		}
	};

	private http(input: Request | string | URL, init: RequestInit): Response {
		const url = new URL(String(input));
		if (url.origin === this.loginBase && TOKEN_PATH.test(url.pathname)) {
			return this.token(url, init);
		}
		if (url.origin !== this.armBase) {
			throw new Error(`unexpected host ${url.origin}`);
		}
		const authorization = new Headers(init.headers).get("authorization") ?? "";
		this.authorizations.push(authorization);
		if (authorization !== `Bearer ${FAKE_ARM_BEARER}`) {
			return json(401, {
				error: { code: "InvalidAuthenticationToken", message: "bad token" },
			});
		}
		if (url.pathname.startsWith(OPERATIONS_PATH)) {
			return this.poll(url.pathname);
		}
		return this.armCall(url, init);
	}

	/** One ARM call: recorded, answered from the resource group, maybe as an operation. */
	private armCall(url: URL, init: RequestInit): Response {
		const text = typeof init.body === "string" ? init.body : "";
		const query = Object.fromEntries(
			[...url.searchParams].filter(([name]) => name !== "api-version")
		);
		const request: ArmRequest = {
			apiVersion: url.searchParams.get("api-version") ?? "",
			method: (init.method ?? "GET") as ArmMethod,
			path: url.pathname,
			...(text ? { body: JSON.parse(text) } : {}),
			...(Object.keys(query).length > 0 ? { query } : {}),
		};
		this.calls.push(request);
		const failure = this.failWith?.(request) ?? null;
		if (failure) {
			return armErrorResponse(failure);
		}
		let answer: unknown;
		try {
			answer = this.answer(request);
		} catch (error) {
			return armErrorResponse(error);
		}
		if (request.method !== "GET") {
			this.onChange?.();
		}
		if (this.asyncOperations && request.method !== "GET") {
			const id = `${OPERATIONS_PATH}${this.operations.size + 1}`;
			this.operations.set(id, 0);
			this.outputs.set(id, request.method === "POST" ? answer : null);
			return new Response(null, {
				headers: {
					"azure-asyncoperation": `${this.armBase}${id}`,
					"retry-after": "1",
				},
				status: request.method === "PUT" ? 201 : 202,
			});
		}
		if (answer === null || answer === undefined) {
			return new Response(null, {
				status: request.method === "DELETE" ? 200 : 204,
			});
		}
		return json(200, answer);
	}

	private token(url: URL, init: RequestInit): Response {
		this.tokenRequests += 1;
		if (this.tokenFailure) {
			return json(this.tokenFailure.status, this.tokenFailure.body);
		}
		const form = new URLSearchParams(String(init.body ?? ""));
		const ok =
			url.pathname === `/${this.account.tenantId}/oauth2/v2.0/token` &&
			form.get("client_id") === this.account.clientId &&
			form.get("client_secret") === this.account.clientSecret &&
			form.get("grant_type") === "client_credentials";
		return ok
			? json(200, { access_token: FAKE_ARM_BEARER, expires_in: 3599 })
			: json(401, { error: "invalid_client" });
	}

	private poll(path: string): Response {
		const seen = this.operations.get(path);
		if (seen === undefined) {
			return json(404, { error: { code: "NotFound", message: path } });
		}
		this.operations.set(path, seen + 1);
		const output = this.outputs.get(path);
		return json(200, {
			...(seen > 0 && output ? { properties: { output } } : {}),
			status: seen === 0 ? "InProgress" : "Succeeded",
		});
	}

	private missing(request: ArmRequest): never {
		throw new ArmError(404, "ResourceNotFound", `${request.path} not found`);
	}

	private answer(request: ArmRequest): unknown {
		const { method, path } = request;
		const isGroup = path.toLowerCase() === this.groupPath.toLowerCase();
		if (!this.inGroup(path) || (isGroup && method !== "GET")) {
			this.outOfScope.push(request);
			throw new ArmError(
				403,
				"AuthorizationFailed",
				`The client does not have authorization to perform ${method} over scope ${path}`
			);
		}
		if (!this.groupExists) {
			throw new ArmError(
				404,
				"ResourceGroupNotFound",
				`Resource group '${this.account.resourceGroup}' could not be found.`
			);
		}
		if (isGroup) {
			return {
				id: this.groupPath,
				name: this.account.resourceGroup,
				properties: { provisioningState: "Succeeded" },
				tags: { ...this.groupTags },
			};
		}
		if (
			method === "GET" &&
			path.toLowerCase() === `${this.groupPath}/resources`.toLowerCase()
		) {
			return { value: this.listed(request.query?.$filter) };
		}
		if (method === "PUT") {
			return this.put(path, request.body as FakeArmResource);
		}
		if (method === "POST") {
			const vmPath = path.slice(0, path.lastIndexOf("/"));
			const action = path.slice(path.lastIndexOf("/") + 1);
			if (action === "runCommand" && this.resources.has(vmPath)) {
				return this.runCommand(vmPath, request);
			}
			const state = VM_ACTIONS[action];
			if (!(this.resources.has(vmPath) && state)) {
				return this.missing(request);
			}
			this.powerStates.set(vmPath, state);
			return null;
		}
		if (path.endsWith("/instanceView")) {
			const vmPath = path.slice(0, -"/instanceView".length);
			const state = this.powerStates.get(vmPath);
			if (!state) {
				return this.missing(request);
			}
			return {
				statuses: [
					{ code: "ProvisioningState/succeeded" },
					{ code: `PowerState/${state}` },
				],
			};
		}
		const existing = this.resources.get(path);
		if (!existing) {
			return this.missing(request);
		}
		if (method === "GET") {
			return existing;
		}
		if (method === "PATCH") {
			const patch = request.body as FakeArmResource;
			this.checkDiskResize(path, existing, patch);
			existing.properties = { ...existing.properties, ...patch.properties };
			return existing;
		}
		this.delete(path);
		return null;
	}

	/** As Azure: a script runs only on a running VM, and its text comes back. */
	private runCommand(vmPath: string, request: ArmRequest): unknown {
		if (this.powerStates.get(vmPath) !== "running") {
			throw new ArmError(409, "OperationNotAllowed", "The VM is not running.");
		}
		const { script } = request.body as { script: string[] };
		const stdout = this.runScript(script.join("\n"));
		const message = `Enable succeeded: \n[stdout]\n${stdout}\n[stderr]\n`;
		return { value: [{ code: "ProvisioningState/succeeded", message }] };
	}

	/**
	 * The resource group's own list (`GET <group>/resources`), all of it or
	 * what a `tagName eq '<name>' and tagValue eq '<value>'` filter names.
	 */
	private listed(filter: string | undefined): { id: string; name: string }[] {
		const tag = TAG_FILTER.exec(filter ?? "");
		return [...this.resources]
			.filter(([, resource]) => {
				const tags = (resource.tags ?? {}) as Record<string, string>;
				return !tag || tags[tag[1] as string] === tag[2];
			})
			.map(([id]) => ({ id, name: id.slice(id.lastIndexOf("/") + 1) }));
	}

	/** As Azure: a disk never shrinks, and an OS disk resizes only while its VM is deallocated. */
	private checkDiskResize(
		path: string,
		disk: FakeArmResource,
		patch: FakeArmResource
	): void {
		const want = patch.properties?.diskSizeGB;
		if (!path.includes("/disks/") || typeof want !== "number") {
			return;
		}
		if (want < Number(disk.properties?.diskSizeGB ?? 0)) {
			throw new ArmError(400, "BadRequest", "Disk size cannot be reduced.");
		}
		const vm = [...this.resources].find(
			([vmPath, resource]) =>
				vmPath.includes(VM_SEGMENT) &&
				(resource.properties?.storageProfile as { osDisk?: { name?: string } })
					?.osDisk?.name === disk.name
		);
		if (vm && this.powerStates.get(vm[0]) !== "deallocated") {
			throw new ArmError(
				409,
				"OperationNotAllowed",
				"An OS disk can be resized only while its VM is deallocated."
			);
		}
	}

	/** As Azure: an existing VM's priority (Spot or Regular) cannot change. */
	private checkPriority(path: string, body: FakeArmResource): void {
		const existing = this.resources.get(path);
		const was = existing?.properties?.priority ?? "Regular";
		if (existing && was !== (body.properties?.priority ?? "Regular")) {
			throw new ArmError(
				409,
				"OperationNotAllowed",
				"Changing property 'priority' is not allowed."
			);
		}
	}

	private diskPath(name: string): string {
		return `${this.groupPath}/providers/Microsoft.Compute/disks/${name}`;
	}

	private put(path: string, body: FakeArmResource): FakeArmResource {
		const resource: FakeArmResource = structuredClone(body);
		if (path.includes("/publicIPAddresses/")) {
			const kept = this.resources.get(path)?.properties?.ipAddress;
			resource.properties = {
				...resource.properties,
				ipAddress: kept ?? this.nextIpv4,
			};
		}
		if (path.includes(VM_SEGMENT)) {
			const storage = resource.properties?.storageProfile as {
				osDisk?: {
					createOption?: string;
					diskSizeGB?: number;
					managedDisk?: { id?: string; storageAccountType?: string };
					name?: string;
				};
			};
			this.checkPriority(path, resource);
			const disk = storage?.osDisk?.name;
			if (storage?.osDisk?.createOption === "Attach") {
				// As Azure: an attached disk is the existing one, kept as it is.
				const id = storage.osDisk.managedDisk?.id ?? "";
				if (!this.resources.has(id)) {
					throw new ArmError(404, "NotFound", `Disk ${id} not found.`);
				}
			} else if (disk) {
				this.resources.set(this.diskPath(disk), {
					name: disk,
					properties: { diskSizeGB: storage.osDisk?.diskSizeGB },
					sku: { name: storage.osDisk?.managedDisk?.storageAccountType },
				});
			}
			if (!this.powerStates.has(path)) {
				this.powerStates.set(path, "running");
			}
		}
		this.resources.set(path, resource);
		return resource;
	}

	private delete(path: string): void {
		const resource = this.resources.get(path);
		this.resources.delete(path);
		this.powerStates.delete(path);
		if (!path.includes(VM_SEGMENT)) {
			return;
		}
		// Only what the VM names with deleteOption Delete goes with it.
		const properties = resource?.properties as {
			networkProfile?: {
				networkInterfaces?: {
					id: string;
					properties?: { deleteOption?: string };
				}[];
			};
			storageProfile?: { osDisk?: { deleteOption?: string; name?: string } };
		};
		for (const nic of properties?.networkProfile?.networkInterfaces ?? []) {
			if (nic.properties?.deleteOption === "Delete") {
				this.deleteNicWithIps(nic.id);
			}
		}
		const osDisk = properties?.storageProfile?.osDisk;
		if (osDisk?.name && osDisk.deleteOption === "Delete") {
			this.resources.delete(this.diskPath(osDisk.name));
		}
	}

	/** A NIC deleted with its VM takes the public IPs it marks deleteOption Delete. */
	private deleteNicWithIps(nicId: string): void {
		const nic = this.resources.get(nicId)?.properties as {
			ipConfigurations?: {
				properties?: {
					publicIPAddress?: {
						id?: string;
						properties?: { deleteOption?: string };
					};
				};
			}[];
		};
		for (const config of nic?.ipConfigurations ?? []) {
			const ip = config.properties?.publicIPAddress;
			if (ip?.id && ip.properties?.deleteOption === "Delete") {
				this.resources.delete(ip.id);
			}
		}
		this.resources.delete(nicId);
	}
}
