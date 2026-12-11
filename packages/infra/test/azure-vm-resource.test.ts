import { describe, expect, test } from "bun:test";
import { Unowned } from "alchemy/AdoptPolicy";
import { Stack } from "alchemy/Stack";
import { Stage } from "alchemy/Stage";
import { Effect, Layer } from "effect";

import { type ArmClient, ArmError, type ArmRequest } from "../src/azure-arm";
import { azureNodeCustomData } from "../src/azure-node-boot";
import type {
	VirtualMachineAttributes,
	VirtualMachineProps,
} from "../src/azure-vm-bodies";
import {
	AzureArm,
	AzureArmFailure,
	azureArmFromEnv,
	virtualMachineService,
} from "../src/azure-vm-resource";

/**
 * The `Azure.VirtualMachine` resource against an in-memory ARM: what it
 * PUTs on create, PATCHes on update, which changes replace the VM, and that
 * delete leaves nothing behind (and tolerates what is already gone).
 */

const SUB = "00000000-0000-0000-0000-000000000001";
const GROUP = "alchemy-admin-sea";
const SUBNET = `/subscriptions/${SUB}/resourceGroups/${GROUP}/providers/Microsoft.Network/virtualNetworks/vnet/subnets/servers`;
const KEY =
	"ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEXAMPLEKEYEXAMPLEKEYEXAMPLEKEYEXAMPLEKE test";
type Json = Record<string, any>;

/** ARM in memory: resources by path, the LRO already settled. */
class MemoryArm implements ArmClient {
	readonly resources = new Map<string, Json>();
	readonly calls: string[] = [];
	failVmPut: ArmError | null = null;
	private vmCount = 0;

	readonly call = <T>(request: ArmRequest): Promise<T | null> => {
		const key = request.path.toLowerCase();
		this.calls.push(
			`${request.method} ${request.path.split("/").slice(-2).join("/")}`
		);
		const missing = () => {
			if (request.notFoundOk) {
				return Promise.resolve(null);
			}
			return Promise.reject(new ArmError(404, "ResourceNotFound", "not found"));
		};
		if (request.method === "GET") {
			if (key.endsWith("/providers/microsoft.compute/virtualmachines")) {
				const value = [...this.resources.values()].filter((r) =>
					String(r.id).includes("/virtualMachines/")
				);
				return Promise.resolve({ value } as T);
			}
			const found = this.resources.get(key);
			return found ? Promise.resolve(structuredClone(found) as T) : missing();
		}
		if (request.method === "DELETE") {
			const found = this.resources.get(key);
			if (!found) {
				return missing();
			}
			this.resources.delete(key);
			// deleteOption Delete: the NIC and the OS disk go with the VM.
			if (key.includes("/virtualmachines/")) {
				const name = key.split("/").at(-1);
				for (const other of [...this.resources.keys()]) {
					if (
						other.endsWith(`/${name}-nic`) ||
						other.endsWith(`/${name}-osdisk`)
					) {
						this.resources.delete(other);
					}
				}
			}
			return Promise.resolve(null);
		}
		const body = structuredClone(request.body ?? {}) as Json;
		const previous = this.resources.get(key);
		if (request.method === "PATCH") {
			if (!previous) {
				return missing();
			}
			previous.properties = {
				...previous.properties,
				hardwareProfile: body.properties?.hardwareProfile,
				userData: body.properties?.userData,
			};
			previous.tags = body.tags;
			return Promise.resolve(structuredClone(previous) as T);
		}
		const name = request.path.split("/").at(-1) ?? "";
		const stored: Json = {
			...body,
			id: request.path,
			name,
			properties: { ...body.properties },
		};
		if (key.includes("/publicipaddresses/")) {
			stored.properties.ipAddress =
				previous?.properties?.ipAddress ?? "20.2.3.4";
		}
		if (key.includes("/networkinterfaces/")) {
			stored.properties.ipConfigurations[0].properties.privateIPAddress =
				"10.20.0.4";
		}
		if (key.includes("/virtualmachines/")) {
			if (this.failVmPut) {
				return Promise.reject(this.failVmPut);
			}
			this.vmCount += 1;
			stored.properties.vmId =
				previous?.properties?.vmId ?? `vm-${this.vmCount}`;
			stored.properties.instanceView = {
				statuses: [{ code: "PowerState/running" }],
			};
			this.resources.set(
				`/subscriptions/${SUB}/resourcegroups/${GROUP}/providers/microsoft.compute/disks/${name}-osdisk`.toLowerCase(),
				{ id: `${name}-osdisk` }
			);
		}
		this.resources.set(key, stored);
		return Promise.resolve(structuredClone(stored) as T);
	};

	get(kind: string, name: string): Json | undefined {
		return [...this.resources.entries()].find(
			([key]) =>
				key.includes(`/${kind.toLowerCase()}/`) &&
				key.endsWith(`/${name.toLowerCase()}`)
		)?.[1];
	}
}

const props = (
	extra: Partial<VirtualMachineProps> = {}
): VirtualMachineProps => ({
	inboundRules: [
		{ ports: "25565", protocol: "Tcp" },
		{ ports: "19132", protocol: "Udp", sources: ["203.0.113.0/24"] },
	],
	location: "eastasia",
	name: "alch-gs-1-vm",
	resourceGroup: GROUP,
	size: "Standard_B2als_v2",
	sshPublicKey: KEY,
	subnetId: SUBNET,
	userData: "AGENT_TOKEN=one\n",
	...extra,
});

function world(stackName = "alchemy", stage = "prod") {
	const arm = new MemoryArm();
	const layer = Layer.mergeAll(
		Layer.succeed(AzureArm, { client: arm, subscriptionId: SUB }),
		Layer.succeed(Stack, { name: stackName } as never),
		Layer.succeed(Stage, stage)
	);
	const run = <A, E>(
		use: (
			service: Effect.Success<typeof virtualMachineService>
		) => Effect.Effect<A, E, Stack | Stage>
	) =>
		Effect.runPromise(
			Effect.flatMap(virtualMachineService, use).pipe(Effect.provide(layer))
		);
	const create = (news: VirtualMachineProps, id = "game") =>
		run((vm) => vm.reconcile({ id, news, output: undefined }));
	const update = (
		news: VirtualMachineProps,
		output: VirtualMachineAttributes
	) => run((vm) => vm.reconcile({ id: "game", news, output }));
	const destroy = (output: VirtualMachineAttributes) =>
		run((vm) => vm.delete({ output }));
	return { arm, create, destroy, run, update };
}

const decode = (text: unknown) =>
	Buffer.from(String(text), "base64").toString("utf8");

describe("Azure.VirtualMachine", () => {
	test("create: NSG, static IPv4, NIC and a key-only VM with the first boot", async () => {
		const { arm, create } = world();
		const customData = azureNodeCustomData({
			agentBundleSha256: "e".repeat(64),
			agentBundleUrl: "https://api.example.com/agent-bundle/e.js",
		});
		const vm = await create(props({ customData, tags: { team: "ops" } }));
		expect(vm).toMatchObject({
			location: "eastasia",
			name: "alch-gs-1-vm",
			powerState: "running",
			privateIpv4: "10.20.0.4",
			publicIpv4: "20.2.3.4",
			resourceGroup: GROUP,
			size: "Standard_B2als_v2",
			tags: { team: "ops" },
			vmId: "vm-1",
		});
		const body = arm.get("virtualMachines", "alch-gs-1-vm") as Json;
		expect(body.properties.hardwareProfile.vmSize).toBe("Standard_B2als_v2");
		expect(
			body.properties.osProfile.linuxConfiguration.disablePasswordAuthentication
		).toBe(true);
		expect(body.properties.osProfile.adminPassword).toBeUndefined();
		expect(
			body.properties.osProfile.linuxConfiguration.ssh.publicKeys[0].keyData
		).toBe(KEY);
		expect(decode(body.properties.osProfile.customData)).toBe(customData);
		expect(decode(body.properties.userData)).toBe("AGENT_TOKEN=one\n");
		expect(body.properties.storageProfile.osDisk).toMatchObject({
			deleteOption: "Delete",
			diskSizeGB: 32,
		});
		// Ownership tags, so `read` and `list` know the VM is this stack's.
		expect(body.tags).toMatchObject({
			"alchemy::id": "game",
			"alchemy::stack": "alchemy",
			"alchemy::stage": "prod",
			team: "ops",
		});
		const nic = arm.get("networkInterfaces", "alch-gs-1-vm-nic") as Json;
		expect(nic.properties.ipConfigurations[0].properties.subnet.id).toBe(
			SUBNET
		);
		expect(nic.properties.networkSecurityGroup.id).toContain(
			"alch-gs-1-vm-nsg"
		);
		const rules = (arm.get("networkSecurityGroups", "alch-gs-1-vm-nsg") as Json)
			.properties.securityRules;
		expect(rules.map((rule: Json) => rule.properties)).toEqual([
			expect.objectContaining({
				destinationPortRange: "25565",
				direction: "Inbound",
				protocol: "Tcp",
				sourceAddressPrefix: "*",
			}),
			expect.objectContaining({
				destinationPortRange: "19132",
				protocol: "Udp",
				sourceAddressPrefixes: ["203.0.113.0/24"],
			}),
		]);
	});

	test("publicIp false: no address, the NIC has none", async () => {
		const { arm, create } = world();
		const vm = await create(props({ publicIp: false }));
		expect(vm.publicIpv4).toBeNull();
		expect(vm.publicIpId).toBeNull();
		expect(arm.get("publicIPAddresses", "alch-gs-1-vm-ip")).toBeUndefined();
	});

	test("update: size, userData and rules change in place; same VM, same IPv4", async () => {
		const { arm, create, update } = world();
		const first = await create(props());
		arm.calls.length = 0;
		const next = props({
			inboundRules: [{ ports: "27015-27030", protocol: "Udp" }],
			size: "Standard_B2as_v2",
			userData: "AGENT_TOKEN=two\n",
		});
		const second = await update(next, first);
		expect(arm.calls).toContain("PATCH virtualMachines/alch-gs-1-vm");
		expect(arm.calls).not.toContain("PUT virtualMachines/alch-gs-1-vm");
		expect(second).toMatchObject({
			publicIpv4: first.publicIpv4,
			size: "Standard_B2as_v2",
			vmId: first.vmId,
		});
		const vm = arm.get("virtualMachines", "alch-gs-1-vm") as Json;
		expect(decode(vm.properties.userData)).toBe("AGENT_TOKEN=two\n");
		const rules = (arm.get("networkSecurityGroups", "alch-gs-1-vm-nsg") as Json)
			.properties.securityRules;
		expect(rules).toHaveLength(1);
		expect(rules[0].properties.destinationPortRange).toBe("27015-27030");
	});

	test("diff: built-from props replace (old one deleted first), live ones update, defaults are no change", async () => {
		const { run } = world();
		const diff = (olds: VirtualMachineProps, news: VirtualMachineProps) =>
			run((vm) => vm.diff({ news, olds }));
		const old = props();
		expect(await diff(old, props({ customData: "#cloud-config\n" }))).toEqual({
			action: "replace",
			deleteFirst: true,
		});
		expect(await diff(old, props({ location: "southeastasia" }))).toEqual({
			action: "replace",
			deleteFirst: true,
		});
		expect(await diff(old, props({ name: "alch-gs-2-vm" }))).toEqual({
			action: "replace",
			deleteFirst: false,
		});
		expect(await diff(old, props({ size: "Standard_B4als_v2" }))).toEqual({
			action: "update",
		});
		expect(await diff(old, props({ tags: { team: "ops" } }))).toEqual({
			action: "update",
		});
		expect(await diff(old, props({ osDiskGb: 32, publicIp: true }))).toEqual({
			action: "noop",
		});
	});

	test("delete leaves nothing; a second delete of what is gone is fine", async () => {
		const { arm, create, destroy } = world();
		const vm = await create(props());
		expect(arm.resources.size).toBeGreaterThanOrEqual(5);
		await destroy(vm);
		expect([...arm.resources.keys()]).toEqual([]);
		await destroy(vm);
		expect(arm.calls.filter((call) => call.startsWith("DELETE"))).toHaveLength(
			10
		);
	});

	test("read: ours as is, a same-named VM of someone else Unowned, gone undefined", async () => {
		const { arm, create, run } = world();
		const vm = await create(props());
		const read = (id: string) =>
			run((service) => service.read({ id, olds: props(), output: vm }));
		expect(Unowned.is(await read("game"))).toBe(false);
		expect((await read("game"))?.vmId).toBe(vm.vmId);
		expect(Unowned.is(await read("another-id"))).toBe(true);
		arm.resources.clear();
		expect(await read("game")).toBeUndefined();
	});

	test("list: only this stack and stage's VMs", async () => {
		const prod = world("alchemy", "prod");
		await prod.create(props());
		const staging = world("alchemy", "staging");
		for (const [key, value] of prod.arm.resources) {
			staging.arm.resources.set(key, value);
		}
		await staging.create(props({ name: "alch-gs-2-vm" }), "other");
		const listed = await staging.run((vm) => vm.list());
		expect(listed.map((vm) => vm.name)).toEqual(["alch-gs-2-vm"]);
	});

	test("an ARM refusal is a typed failure with Azure's code", async () => {
		const { arm, run } = world();
		arm.failVmPut = new ArmError(409, "SkuNotAvailable", "not in this region");
		const failure = await run((vm) =>
			vm
				.reconcile({ id: "game", news: props(), output: undefined })
				.pipe(Effect.flip)
		);
		expect(failure).toBeInstanceOf(AzureArmFailure);
		expect(failure).toMatchObject({ code: "SkuNotAvailable", status: 409 });
	});

	test("without credentials the provider still builds; the first call names what is missing", async () => {
		const failure = await Effect.runPromise(
			Effect.gen(function* () {
				const { client } = yield* AzureArm;
				return yield* Effect.promise(() =>
					client
						.call({ apiVersion: "x", method: "GET", path: "/subscriptions" })
						.catch((error: Error) => error.message)
				);
			}).pipe(Effect.provide(azureArmFromEnv({ AZURE_TENANT_ID: "t" })))
		);
		expect(failure).toBe(
			"Azure is not configured: set AZURE_CLIENT_ID, AZURE_CLIENT_SECRET, AZURE_SUBSCRIPTION_ID"
		);
	});
});
