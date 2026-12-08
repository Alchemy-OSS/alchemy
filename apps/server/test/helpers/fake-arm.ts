import type { AzureConfig } from "../../src/config-azure";
import {
	type ArmClient,
	ArmError,
	type ArmRequest,
} from "../../src/nodes/arm-client";

/**
 * Azure faked at the ARM boundary ({@link ArmClient}): an in-memory
 * resource group that answers the calls AzureVms makes the way ARM does
 * (PUT creates or replaces, PATCH merges, POST runs a VM action, DELETE
 * removes, 404 unless `notFoundOk`). A VM PUT also makes its OS disk; a
 * VM DELETE takes its NIC and disk with it (deleteOption Delete).
 */

export const TEST_SUBSCRIPTION = "00000000-0000-4000-8000-000000000001";
export const TEST_GROUP = "alchemy-nodes";
const GROUP_PATH = `/subscriptions/${TEST_SUBSCRIPTION}/resourceGroups/${TEST_GROUP}`;

export function testAzureConfig(
	overrides: Partial<AzureConfig> = {}
): AzureConfig {
	return {
		agentBundleSha256: "b".repeat(64),
		agentBundleUrl: "https://downloads.example.com/agent/agent.js",
		clientId: "00000000-0000-4000-8000-000000000002",
		clientSecret: "test-client-secret-not-real",
		image: {
			offer: "ubuntu-24_04-lts",
			publisher: "Canonical",
			sku: "server",
			version: "latest",
		},
		location: "southeastasia",
		resourceGroup: TEST_GROUP,
		sizes: ["Standard_B2ats_v2", "Standard_B2s"],
		subnetId: `${GROUP_PATH}/providers/Microsoft.Network/virtualNetworks/alchemy-vnet/subnets/nodes`,
		subscriptionId: TEST_SUBSCRIPTION,
		tenantId: "00000000-0000-4000-8000-000000000003",
		vmSize: "Standard_B2ats_v2",
		...overrides,
	};
}

type Resource = Record<string, unknown> & {
	properties?: Record<string, unknown>;
};

const VM_SEGMENT = "/providers/Microsoft.Compute/virtualMachines/";
const VM_ACTIONS: Record<string, string> = {
	deallocate: "deallocated",
	powerOff: "stopped",
	restart: "running",
	start: "running",
};

/** The short form of a call, for asserting order: `PUT nsg alch-ryu-x-nsg`. */
export function describeCall(request: ArmRequest): string {
	const parts = request.path.split("/");
	const kinds: Record<string, string> = {
		disks: "disk",
		networkInterfaces: "nic",
		networkSecurityGroups: "nsg",
		publicIPAddresses: "ip",
		virtualMachines: "vm",
	};
	const typeIndex = parts.findIndex((part) => part in kinds);
	const kind = kinds[parts[typeIndex] ?? ""] ?? "?";
	const rest = parts.slice(typeIndex + 1).join("/");
	return `${request.method} ${kind} ${rest}`;
}

export class FakeArm implements ArmClient {
	readonly calls: ArmRequest[] = [];
	readonly resources = new Map<string, Resource>();
	readonly powerStates = new Map<string, string>();
	/** Public IPv4 ARM assigns to the next public IP created. */
	nextIpv4 = "20.40.60.80";
	/** Return an error to make a call fail (after it is recorded). */
	failWith: ((request: ArmRequest) => Error | null) | null = null;

	/** The calls in their short form ({@link describeCall}). */
	log(): string[] {
		return this.calls.map(describeCall);
	}

	/** The body a PUT sent to a path ending in `suffix`. */
	resource(suffix: string): Resource | undefined {
		for (const [path, resource] of this.resources) {
			if (path.endsWith(suffix)) {
				return resource;
			}
		}
		return undefined;
	}

	call = <T = unknown>(request: ArmRequest): Promise<T | null> => {
		this.calls.push(request);
		const failure = this.failWith?.(request) ?? null;
		if (failure) {
			return Promise.reject(failure);
		}
		try {
			return Promise.resolve(this.answer(request) as T | null);
		} catch (error) {
			return Promise.reject(error);
		}
	};

	private missing(request: ArmRequest): null {
		if (request.notFoundOk) {
			return null;
		}
		throw new ArmError(404, "ResourceNotFound", `${request.path} not found`);
	}

	private answer(request: ArmRequest): unknown {
		const { method, path } = request;
		if (method === "PUT") {
			return this.put(path, request.body as Resource);
		}
		if (method === "POST") {
			const vmPath = path.slice(0, path.lastIndexOf("/"));
			const action = path.slice(path.lastIndexOf("/") + 1);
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
			const patch = request.body as Resource;
			existing.properties = { ...existing.properties, ...patch.properties };
			return existing;
		}
		this.delete(path);
		return null;
	}

	private put(path: string, body: Resource): Resource {
		const resource: Resource = structuredClone(body);
		if (path.includes("/publicIPAddresses/")) {
			const kept = this.resources.get(path)?.properties?.ipAddress;
			resource.properties = {
				...resource.properties,
				ipAddress: kept ?? this.nextIpv4,
			};
		}
		if (path.includes(VM_SEGMENT)) {
			const storage = resource.properties?.storageProfile as {
				osDisk?: { name?: string };
			};
			const disk = storage?.osDisk?.name;
			if (disk) {
				this.resources.set(
					`${GROUP_PATH}/providers/Microsoft.Compute/disks/${disk}`,
					{ name: disk }
				);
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
		const properties = resource?.properties as {
			networkProfile?: { networkInterfaces?: { id: string }[] };
			storageProfile?: { osDisk?: { name?: string } };
		};
		for (const nic of properties?.networkProfile?.networkInterfaces ?? []) {
			this.resources.delete(nic.id);
		}
		const disk = properties?.storageProfile?.osDisk?.name;
		if (disk) {
			this.resources.delete(
				`${GROUP_PATH}/providers/Microsoft.Compute/disks/${disk}`
			);
		}
	}
}
