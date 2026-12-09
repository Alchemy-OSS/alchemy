import { describe, expect, test } from "bun:test";

import { ArmError } from "../src/nodes/arm-client";
import {
	AZURE_MANAGED_TAG,
	COMPUTE_API_VERSION,
	NETWORK_API_VERSION,
	OS_DISK_GB,
} from "../src/nodes/azure-resources";
import { AzureVms } from "../src/nodes/azure-vm";
import type { NodeSpec } from "../src/nodes/node-spec";
import {
	FakeArm,
	nodeNsgAzureConfig,
	testAzureConfig,
} from "./helpers/fake-arm";

/**
 * AzureVms against Azure faked at the HTTP boundary (helpers/fake-arm.ts,
 * the real ARM client on top): the resources a node gets in both NSG
 * modes, their bodies and tags, the VM actions, and a delete that leaves
 * nothing. The cost guard and the resource group scope have their own
 * file (azure-guard.test.ts), the names and the NSG rules too
 * (azure-resources.test.ts).
 */

const SPEC: NodeSpec = {
	id: "65f0000000000000000000aa",
	kind: "ryu_node",
	ports: [
		{ port: 443, protocol: "tcp" },
		{ port: 27_015, protocol: "udp" },
		{ port: 443, protocol: "tcp" },
	],
	publicIp: true,
	size: "Standard_B2ats_v2",
	sources: ["10.20.0.0/24"],
	tags: {},
};
const BOOT = {
	customData: "#!/bin/bash\necho boot\n",
	userData: "AGENT_TOKEN=t1\n",
};
const fromBase64 = (value: unknown) =>
	Buffer.from(String(value), "base64").toString("utf8");

const world = (config = testAzureConfig()) => {
	const arm = new FakeArm(config);
	return { arm, config, vms: new AzureVms(arm.client(), config) };
};
/** The bodies of the PUTs a create sent, in order. */
const puts = (arm: FakeArm) =>
	arm.calls.filter((call) => call.method === "PUT");

describe("Arm64 sizes (N-8)", () => {
	test("an Arm64 size boots the Arm64 image; the rest stays the same", async () => {
		const { arm, vms } = world();
		await vms.create({ ...SPEC, size: "Standard_B2pts_v2" }, BOOT);
		const vm = arm.resource("-vm")?.properties as Record<string, any>;
		expect(vm.hardwareProfile).toEqual({ vmSize: "Standard_B2pts_v2" });
		expect(vm.storageProfile.imageReference).toEqual({
			offer: "ubuntu-24_04-lts",
			publisher: "Canonical",
			sku: "server-arm64",
			version: "latest",
		});
		expect(fromBase64(vm.userData)).toBe(BOOT.userData);
	});
});

describe("AzureVms", () => {
	test("create (default, AZURE_NODE_NSG=subnet): static IP, NIC without an NSG, then the VM; no NSG is made", async () => {
		const { arm, config, vms } = world();
		await vms.create(SPEC, BOOT);
		const { id } = SPEC;
		expect(arm.log()).toEqual([
			"GET group",
			`PUT ip alch-ryu-${id}-ip`,
			`PUT nic alch-ryu-${id}-nic`,
			"GET group",
			`PUT vm alch-ryu-${id}-vm`,
		]);
		expect(puts(arm).map((call) => call.apiVersion)).toEqual([
			NETWORK_API_VERSION,
			NETWORK_API_VERSION,
			COMPUTE_API_VERSION,
		]);
		for (const call of puts(arm)) {
			const body = call.body as {
				location: string;
				tags: Record<string, string>;
			};
			expect(
				call.path.startsWith(
					`/subscriptions/${config.subscriptionId}/resourceGroups/${config.resourceGroup}/providers/`
				)
			).toBe(true);
			expect(body.location).toBe("southeastasia");
			expect(body.tags).toEqual({
				[AZURE_MANAGED_TAG]: "true",
				"alchemy-node-id": id,
				"alchemy-node-kind": "ryu_node",
			});
		}
		expect(arm.resource("-nsg")).toBeUndefined();
		const ip = arm.resource("-ip");
		expect(ip?.properties).toMatchObject({
			publicIPAddressVersion: "IPv4",
			publicIPAllocationMethod: "Static",
		});
		expect(ip?.sku).toEqual({ name: "Standard", tier: "Regional" });
		const nic = arm.resource("-nic")?.properties as {
			ipConfigurations: { properties: Record<string, any> }[];
			networkSecurityGroup?: unknown;
		};
		expect(nic.networkSecurityGroup).toBeUndefined();
		expect(nic.ipConfigurations[0]?.properties.subnet?.id).toBe(
			config.subnetId
		);
		const address = nic.ipConfigurations[0]?.properties.publicIPAddress;
		expect(address.id).toEndWith(`alch-ryu-${id}-ip`);
		const vm = arm.resource("-vm")?.properties as Record<string, any>;
		expect(vm.hardwareProfile).toEqual({ vmSize: "Standard_B2ats_v2" });
		expect(fromBase64(vm.osProfile.customData)).toBe(BOOT.customData);
		expect(fromBase64(vm.userData)).toBe(BOOT.userData);
		expect(vm.osProfile.linuxConfiguration.disablePasswordAuthentication).toBe(
			true
		);
		expect(vm.storageProfile.imageReference).toEqual({
			offer: "ubuntu-24_04-lts",
			publisher: "Canonical",
			sku: "server",
			version: "latest",
		});
		expect(await vms.publicIpv4(SPEC)).toBe("20.40.60.80");
		expect(await vms.exists(SPEC)).toBe(true);
		expect(await vms.powerState(SPEC)).toBe("running");
	});

	test("deleteOption Delete on the NIC, the OS disk and the public IP; the disk is a 32 GiB Standard SSD", async () => {
		const { arm, vms } = world();
		await vms.create(SPEC, BOOT);
		const vm = arm.resource("-vm")?.properties as Record<string, any>;
		expect(vm.networkProfile.networkInterfaces[0].properties.deleteOption).toBe(
			"Delete"
		);
		expect(OS_DISK_GB).toBe(32);
		expect(vm.storageProfile.osDisk).toEqual({
			createOption: "FromImage",
			deleteOption: "Delete",
			diskSizeGB: 32,
			managedDisk: { storageAccountType: "StandardSSD_LRS" },
			name: `alch-ryu-${SPEC.id}-osdisk`,
		});
		const nic = arm.resource("-nic")?.properties as {
			ipConfigurations: { properties: Record<string, any> }[];
		};
		expect(
			nic.ipConfigurations[0]?.properties.publicIPAddress.properties
		).toEqual({ deleteOption: "Delete" });
		expect(arm.resource("-osdisk")).toMatchObject({
			properties: { diskSizeGB: 32 },
			sku: { name: "StandardSSD_LRS" },
		});
		// The fake deletes with a VM only what the VM marks: a VM removed by
		// hand (or by the cost guard) therefore leaves nothing billing.
		expect(arm.resources.size).toBe(4);
		const path = [...arm.resources.keys()].find((key) => key.endsWith("-vm"));
		await arm.client().call({
			apiVersion: COMPUTE_API_VERSION,
			method: "DELETE",
			path: path as string,
		});
		expect([...arm.resources.keys()]).toEqual([]);
	});

	test("AZURE_NODE_NSG=node: the node's own NSG first, attached to the NIC", async () => {
		const { arm, vms } = world(nodeNsgAzureConfig());
		await vms.create(SPEC, BOOT);
		const { id } = SPEC;
		expect(arm.writes()).toEqual([
			`PUT nsg alch-ryu-${id}-nsg`,
			`PUT ip alch-ryu-${id}-ip`,
			`PUT nic alch-ryu-${id}-nic`,
			`PUT vm alch-ryu-${id}-vm`,
		]);
		const nic = arm.resource("-nic")?.properties as {
			networkSecurityGroup: { id: string };
		};
		expect(nic.networkSecurityGroup.id).toEndWith(`alch-ryu-${id}-nsg`);
		const rules = arm.resource("-nsg")?.properties?.securityRules as {
			name: string;
		}[];
		expect(rules.map((rule) => rule.name)).toEqual([
			"in-tcp-443",
			"in-udp-27015",
			"out-deny-tcp-25",
			"out-deny-tcp-465",
			"out-deny-tcp-587",
		]);
		expect(arm.resources.size).toBe(5);
		await vms.delete(SPEC);
		expect(arm.resources.size).toBe(0);
	});

	test("without a public IP: no IP resource, the NIC has none; caller tags on every resource, Alchemy's win", async () => {
		const { arm, vms } = world();
		const spec: NodeSpec = {
			...SPEC,
			publicIp: false,
			tags: { "alchemy-node-kind": "spoofed", "ryu-basis": "trial" },
		};
		await vms.create(spec, BOOT);
		const { id } = SPEC;
		expect(arm.writes()).toEqual([
			`PUT nic alch-ryu-${id}-nic`,
			`PUT vm alch-ryu-${id}-vm`,
		]);
		for (const call of puts(arm)) {
			expect((call.body as { tags: Record<string, string> }).tags).toEqual({
				[AZURE_MANAGED_TAG]: "true",
				"alchemy-node-id": id,
				"alchemy-node-kind": "ryu_node",
				"ryu-basis": "trial",
			});
		}
		const nic = arm.resource("-nic")?.properties as {
			ipConfigurations: { properties: Record<string, unknown> }[];
		};
		expect(nic.ipConfigurations[0]?.properties.publicIPAddress).toBeUndefined();
		expect(await vms.publicIpv4(spec)).toBeNull();
		await vms.delete(spec);
		expect(arm.resources.size).toBe(0);
	});

	test("operator tags (AZURE_RESOURCE_TAGS, AZURE_NODE_ID_TAG) on every resource: they win over caller tags, Alchemy's win over both", async () => {
		const { arm, vms } = world(
			nodeNsgAzureConfig({
				nodeIdTag: "fleet-node-id",
				resourceTags: { "managed-by": "alchemy", Owner: "ops-guard" },
			})
		);
		const { id } = SPEC;
		await vms.create(
			{
				...SPEC,
				tags: {
					"alchemy-managed": "false",
					basis: "trial",
					"fleet-node-id": "spoofed",
					owner: "caller",
				},
			},
			BOOT
		);
		expect(puts(arm)).toHaveLength(4);
		for (const call of puts(arm)) {
			expect((call.body as { tags: Record<string, string> }).tags).toEqual({
				[AZURE_MANAGED_TAG]: "true",
				"alchemy-node-id": id,
				"alchemy-node-kind": "ryu_node",
				basis: "trial",
				"fleet-node-id": id,
				"managed-by": "alchemy",
				Owner: "ops-guard",
			});
		}
	});

	test("a region of AZURE_REGIONS puts the resources there and the NIC in its subnet", async () => {
		const base = testAzureConfig();
		const euSubnet = base.subnetId.replace("/subnets/nodes", "/subnets/eu");
		const { arm, vms } = world(
			testAzureConfig({
				regions: new Map([
					[base.location, base.subnetId],
					["westeurope", euSubnet],
				]),
			})
		);
		await vms.create({ ...SPEC, region: "westeurope" }, BOOT);
		for (const call of puts(arm)) {
			expect((call.body as { location: string }).location).toBe("westeurope");
		}
		const nic = arm.resource("-nic")?.properties as {
			ipConfigurations: { properties: { subnet: { id: string } } }[];
		};
		expect(nic.ipConfigurations[0]?.properties.subnet.id).toBe(euSubnet);
	});

	test("create again (a resumed half-done create) keeps the IP and changes nothing else", async () => {
		const { arm, vms } = world();
		await vms.create(SPEC, BOOT);
		arm.nextIpv4 = "20.0.0.99";
		await vms.create(SPEC, BOOT);
		expect(await vms.publicIpv4(SPEC)).toBe("20.40.60.80");
		expect(arm.resources.size).toBe(4);
	});

	test("stop, deallocate, start, restart and the power state", async () => {
		const { arm, vms } = world();
		await vms.create(SPEC, BOOT);
		await vms.stop(SPEC);
		expect(await vms.powerState(SPEC)).toBe("stopped");
		await vms.deallocate(SPEC);
		expect(await vms.powerState(SPEC)).toBe("deallocated");
		await vms.start(SPEC);
		expect(await vms.powerState(SPEC)).toBe("running");
		await vms.restart(SPEC);
		const actions = arm.calls
			.filter((call) => call.method === "POST")
			.map((call) => call.path.split("/").at(-1));
		expect(actions).toEqual(["powerOff", "deallocate", "start", "restart"]);
	});

	test("start with a boot writes the new agent env first, then starts", async () => {
		const { arm, vms } = world();
		await vms.create(SPEC, BOOT);
		await vms.deallocate(SPEC);
		const before = arm.calls.length;
		await vms.start(SPEC, { userData: "AGENT_TOKEN=t3\n" });
		expect(arm.log().slice(before)).toEqual([
			"GET group",
			`PATCH vm alch-ryu-${SPEC.id}-vm`,
			"GET group",
			`POST vm alch-ryu-${SPEC.id}-vm/start`,
		]);
		const vm = arm.resource("-vm")?.properties as Record<string, unknown>;
		expect(fromBase64(vm.userData)).toBe("AGENT_TOKEN=t3\n");
	});

	test("setUserData replaces the agent env only", async () => {
		const { arm, vms } = world();
		await vms.create(SPEC, BOOT);
		await vms.setUserData(SPEC, "AGENT_TOKEN=t2\n");
		const patch = arm.calls.at(-1);
		expect(patch?.method).toBe("PATCH");
		const sent = patch?.body as { properties: object } | undefined;
		expect(Object.keys(sent?.properties ?? {})).toEqual(["userData"]);
		const vm = arm.resource("-vm")?.properties as Record<string, unknown>;
		expect(fromBase64(vm.userData)).toBe("AGENT_TOKEN=t2\n");
		expect(
			fromBase64((vm.osProfile as { customData: string }).customData)
		).toBe(BOOT.customData);
	});

	test("ensureNsg rewrites the rules from the spec (node mode); in subnet mode it writes nothing", async () => {
		const { arm, vms } = world(nodeNsgAzureConfig());
		await vms.create(SPEC, BOOT);
		expect(
			await vms.ensureNsg({
				...SPEC,
				ports: [{ port: 8080, protocol: "tcp" }],
			})
		).toEndWith(`alch-ryu-${SPEC.id}-nsg`);
		const rules = arm.resource("-nsg")?.properties?.securityRules as {
			name: string;
		}[];
		expect(rules.map((rule) => rule.name)).toEqual([
			"in-tcp-8080",
			"out-deny-tcp-25",
			"out-deny-tcp-465",
			"out-deny-tcp-587",
		]);
		const subnet = world();
		expect(await subnet.vms.ensureNsg(SPEC)).toBeNull();
		expect(subnet.arm.calls).toEqual([]);
	});

	test("delete leaves nothing, and deleting again is a no-op", async () => {
		const { arm, vms } = world();
		await vms.create(SPEC, BOOT);
		expect(arm.resources.size).toBe(4);
		await vms.delete(SPEC);
		expect(arm.resources.size).toBe(0);
		const deletes = arm.calls.filter((call) => call.method === "DELETE");
		// VM, NIC, disk, IP and the NSG an older node may have.
		expect(deletes).toHaveLength(5);
		expect(deletes[0]?.path).toEndWith("-vm");
		// Everything is gone already: every DELETE answers 404, none throws.
		await vms.delete(SPEC);
		expect(arm.calls.filter((call) => call.method === "DELETE")).toHaveLength(
			10
		);
		expect(await vms.exists(SPEC)).toBe(false);
		expect(await vms.powerState(SPEC)).toBeNull();
		expect(await vms.publicIpv4(SPEC)).toBeNull();
	});

	test("a node created with its own NSG is deleted whole after the config went back to subnet", async () => {
		const arm = new FakeArm();
		await new AzureVms(arm.client(), nodeNsgAzureConfig()).create(SPEC, BOOT);
		expect(arm.resource("-nsg")).toBeDefined();
		await new AzureVms(arm.client(), testAzureConfig()).delete(SPEC);
		expect([...arm.resources.keys()]).toEqual([]);
	});

	test("a half-created node (no VM) is cleaned up too", async () => {
		const { arm, vms } = world();
		arm.failWith = (request) =>
			request.path.endsWith("-vm") && request.method === "PUT"
				? new ArmError(409, "SkuNotAvailable", "no capacity")
				: null;
		await expect(vms.create(SPEC, BOOT)).rejects.toThrow("SkuNotAvailable");
		expect(arm.resources.size).toBe(2);
		arm.failWith = null;
		await vms.delete(SPEC);
		expect(arm.resources.size).toBe(0);
	});

	test("long-running operations: every write waits for its operation to succeed", async () => {
		const { arm, vms } = world();
		arm.asyncOperations = true;
		await vms.create(SPEC, BOOT);
		await vms.deallocate(SPEC);
		expect(await vms.powerState(SPEC)).toBe("deallocated");
		await vms.delete(SPEC);
		expect(arm.resources.size).toBe(0);
		// Each PUT is read back once its operation ended.
		const gets = arm.calls.filter((call) => call.method === "GET");
		expect(gets.length).toBeGreaterThanOrEqual(4);
	});
});
