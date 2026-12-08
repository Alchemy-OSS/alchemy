import { describe, expect, test } from "bun:test";
import { createPublicKey } from "node:crypto";

import { ArmError } from "../src/nodes/arm-client";
import {
	AZURE_MANAGED_TAG,
	AzureVms,
	azureNames,
	COMPUTE_API_VERSION,
	NETWORK_API_VERSION,
	throwawaySshPublicKey,
} from "../src/nodes/azure-vm";
import type { NodeSpec } from "../src/nodes/node-spec";
import { INTERNET_SOURCE, nsgRules } from "../src/nodes/nsg-rules";
import { FakeArm, testAzureConfig } from "./helpers/fake-arm";

/**
 * AzureVms against Azure faked at the HTTP boundary (helpers/fake-arm.ts,
 * the real ARM client on top): the resources a node gets, their bodies,
 * the VM actions and a delete that leaves nothing.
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

const world = () => {
	const arm = new FakeArm();
	return { arm, vms: new AzureVms(arm.client(), testAzureConfig()) };
};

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

describe("names and rules", () => {
	test("names derive from the kind and the id", () => {
		expect(azureNames(SPEC)).toEqual({
			ip: "alch-ryu-65f0000000000000000000aa-ip",
			nic: "alch-ryu-65f0000000000000000000aa-nic",
			nsg: "alch-ryu-65f0000000000000000000aa-nsg",
			osDisk: "alch-ryu-65f0000000000000000000aa-osdisk",
			vm: "alch-ryu-65f0000000000000000000aa-vm",
		});
		expect(azureNames({ id: "x1", kind: "game_server" }).vm).toBe(
			"alch-gs-x1-vm"
		);
	});

	test("one rule per port (duplicates dropped), open to the named sources only", () => {
		const rules = nsgRules(SPEC);
		expect(rules.map((rule) => rule.name)).toEqual([
			"in-tcp-443",
			"in-udp-27015",
			"out-deny-tcp-25",
			"out-deny-tcp-465",
			"out-deny-tcp-587",
		]);
		expect(rules[0]?.properties).toMatchObject({
			access: "Allow",
			destinationPortRange: "443",
			direction: "Inbound",
			priority: 1000,
			protocol: "Tcp",
			sourceAddressPrefix: "10.20.0.0/24",
		});
		expect(rules[1]?.properties).toMatchObject({
			priority: 1010,
			protocol: "Udp",
			sourceAddressPrefix: "10.20.0.0/24",
		});
		const two = nsgRules({ ...SPEC, sources: ["10.20.0.0/24", "10.30.0.4"] });
		expect(two[0]?.properties).toMatchObject({
			sourceAddressPrefixes: ["10.20.0.0/24", "10.30.0.4"],
		});
		expect(two[0]?.properties).not.toHaveProperty("sourceAddressPrefix");
		// Nothing is ever open to anywhere, and SSH and ICMP are never opened.
		const inbound = [...rules, ...two].filter(
			(rule) => rule.properties.direction === "Inbound"
		);
		expect(inbound).toHaveLength(4);
		for (const rule of inbound) {
			expect(rule.properties.access).toBe("Allow");
			expect(rule.properties.sourceAddressPrefix).not.toBe("*");
			expect(rule.properties.destinationPortRange).not.toBe("22");
			expect(rule.properties.protocol).not.toBe("Icmp");
		}
	});

	test("no source named: no inbound rule at all, the mail ports still denied", () => {
		const rules = nsgRules({ ...SPEC, sources: [] });
		expect(
			rules.every((rule) => rule.properties.direction === "Outbound")
		).toBe(true);
		expect(rules.map((rule) => rule.properties)).toEqual(
			[25, 465, 587].map((port, index) =>
				expect.objectContaining({
					access: "Deny",
					destinationAddressPrefix: "Internet",
					destinationPortRange: String(port),
					priority: 100 + index * 10,
					protocol: "Tcp",
				})
			)
		);
	});

	test("a game server's player ports are open to the internet tag", () => {
		const rules = nsgRules({ ...SPEC, sources: [INTERNET_SOURCE] });
		expect(rules[0]?.properties.sourceAddressPrefix).toBe("Internet");
	});

	test("the admin key Azure requires is a valid OpenSSH RSA key, fresh each time", () => {
		const key = throwawaySshPublicKey();
		const [type, blob, comment] = key.split(" ");
		expect(type).toBe("ssh-rsa");
		expect(comment).toBe("alchemy-node-throwaway");
		const raw = Buffer.from(blob as string, "base64");
		const fields: Buffer[] = [];
		for (let offset = 0; offset < raw.length; ) {
			const length = raw.readUInt32BE(offset);
			fields.push(raw.subarray(offset + 4, offset + 4 + length));
			offset += 4 + length;
		}
		expect(fields).toHaveLength(3);
		expect(fields[0]?.toString()).toBe("ssh-rsa");
		// The modulus as a JWK gives back a 3072-bit RSA key.
		const unsigned = (field: Buffer) =>
			(field[0] === 0 ? field.subarray(1) : field).toString("base64url");
		const parsed = createPublicKey({
			format: "jwk",
			key: {
				e: unsigned(fields[1] as Buffer),
				kty: "RSA",
				n: unsigned(fields[2] as Buffer),
			},
		});
		expect(parsed.asymmetricKeyDetails?.modulusLength).toBe(3072);
		expect(throwawaySshPublicKey()).not.toBe(key);
	});
});

describe("AzureVms", () => {
	test("create: NSG, static IP, NIC in the subnet, then the VM", async () => {
		const { arm, vms } = world();
		await vms.create(SPEC, BOOT);
		const { id } = SPEC;
		expect(arm.log()).toEqual([
			`PUT nsg alch-ryu-${id}-nsg`,
			`PUT ip alch-ryu-${id}-ip`,
			`PUT nic alch-ryu-${id}-nic`,
			`PUT vm alch-ryu-${id}-vm`,
		]);
		expect(arm.calls.map((call) => call.apiVersion)).toEqual([
			NETWORK_API_VERSION,
			NETWORK_API_VERSION,
			NETWORK_API_VERSION,
			COMPUTE_API_VERSION,
		]);
		const config = testAzureConfig();
		for (const call of arm.calls) {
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
		const ip = arm.resource("-ip")?.properties;
		expect(ip).toMatchObject({ publicIPAllocationMethod: "Static" });
		const nic = arm.resource("-nic")?.properties as {
			ipConfigurations: { properties: Record<string, { id: string }> }[];
			networkSecurityGroup: { id: string };
		};
		expect(nic.ipConfigurations[0]?.properties.subnet?.id).toBe(
			config.subnetId
		);
		expect(nic.ipConfigurations[0]?.properties.publicIPAddress?.id).toEndWith(
			`alch-ryu-${id}-ip`
		);
		expect(nic.networkSecurityGroup.id).toEndWith(`alch-ryu-${id}-nsg`);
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
		expect(vm.storageProfile.osDisk).toMatchObject({
			deleteOption: "Delete",
			name: `alch-ryu-${id}-osdisk`,
		});
		expect(vm.networkProfile.networkInterfaces[0].properties.deleteOption).toBe(
			"Delete"
		);
		expect(await vms.publicIpv4(SPEC)).toBe("20.40.60.80");
		expect(await vms.exists(SPEC)).toBe(true);
		expect(await vms.powerState(SPEC)).toBe("running");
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
		expect(arm.log()).toEqual([
			`PUT nsg alch-ryu-${id}-nsg`,
			`PUT nic alch-ryu-${id}-nic`,
			`PUT vm alch-ryu-${id}-vm`,
		]);
		for (const call of arm.calls) {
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

	test("a region of AZURE_REGIONS puts the resources there and the NIC in its subnet", async () => {
		const arm = new FakeArm();
		const base = testAzureConfig();
		const euSubnet = base.subnetId.replace("/subnets/nodes", "/subnets/eu");
		const vms = new AzureVms(
			arm.client(),
			testAzureConfig({
				regions: new Map([
					[base.location, base.subnetId],
					["westeurope", euSubnet],
				]),
			})
		);
		await vms.create({ ...SPEC, region: "westeurope" }, BOOT);
		for (const call of arm.calls) {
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
		expect(arm.resources.size).toBe(5);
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

	test("ensureNsg rewrites the rules from the spec", async () => {
		const { arm, vms } = world();
		await vms.create(SPEC, BOOT);
		await vms.ensureNsg({ ...SPEC, ports: [{ port: 8080, protocol: "tcp" }] });
		const rules = arm.resource("-nsg")?.properties?.securityRules as {
			name: string;
		}[];
		expect(rules.map((rule) => rule.name)).toEqual([
			"in-tcp-8080",
			"out-deny-tcp-25",
			"out-deny-tcp-465",
			"out-deny-tcp-587",
		]);
	});

	test("delete leaves nothing, and deleting again is a no-op", async () => {
		const { arm, vms } = world();
		await vms.create(SPEC, BOOT);
		expect(arm.resources.size).toBe(5);
		await vms.delete(SPEC);
		expect(arm.resources.size).toBe(0);
		const deletes = arm.calls.filter((call) => call.method === "DELETE");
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

	test("a half-created node (no VM) is cleaned up too", async () => {
		const { arm, vms } = world();
		arm.failWith = (request) =>
			request.path.endsWith("-vm") && request.method === "PUT"
				? new ArmError(409, "SkuNotAvailable", "no capacity")
				: null;
		await expect(vms.create(SPEC, BOOT)).rejects.toThrow("SkuNotAvailable");
		expect(arm.resources.size).toBe(3);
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
