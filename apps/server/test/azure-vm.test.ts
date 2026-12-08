import { describe, expect, test } from "bun:test";
import { createPublicKey } from "node:crypto";

import {
	AZURE_MANAGED_TAG,
	AzureVms,
	azureNames,
	COMPUTE_API_VERSION,
	NETWORK_API_VERSION,
	nsgRules,
	throwawaySshPublicKey,
} from "../src/nodes/azure-vm";
import type { NodeSpec } from "../src/nodes/node-spec";
import { FakeArm, testAzureConfig } from "./helpers/fake-arm";

/**
 * AzureVms against a fake ARM (helpers/fake-arm.ts): the resources a node
 * gets, their bodies, the VM actions and a delete that leaves nothing.
 */

const SPEC: NodeSpec = {
	id: "65f0000000000000000000aa",
	kind: "ryu_node",
	ports: [
		{ port: 443, protocol: "tcp" },
		{ port: 27_015, protocol: "udp", sources: ["10.0.0.0/8"] },
		{ port: 443, protocol: "tcp" },
	],
	size: "Standard_B2ats_v2",
};
const BOOT = {
	customData: "#!/bin/bash\necho boot\n",
	userData: "AGENT_TOKEN=t1\n",
};
const fromBase64 = (value: unknown) =>
	Buffer.from(String(value), "base64").toString("utf8");

const world = () => {
	const arm = new FakeArm();
	return { arm, vms: new AzureVms(arm, testAzureConfig()) };
};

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

	test("one rule per port (duplicates dropped), sources kept, ICMP last", () => {
		const rules = nsgRules(SPEC);
		expect(rules.map((rule) => rule.name)).toEqual([
			"in-tcp-443",
			"in-udp-27015",
			"in-icmp",
		]);
		expect(rules[0]?.properties).toMatchObject({
			access: "Allow",
			destinationPortRange: "443",
			direction: "Inbound",
			priority: 1000,
			protocol: "Tcp",
			sourceAddressPrefix: "*",
		});
		expect(rules[1]?.properties).toMatchObject({
			priority: 1010,
			protocol: "Udp",
			sourceAddressPrefixes: ["10.0.0.0/8"],
		});
		expect(rules[1]?.properties).not.toHaveProperty("sourceAddressPrefix");
		expect(rules[2]?.properties).toMatchObject({
			priority: 4000,
			protocol: "Icmp",
		});
		// SSH is never opened by the rules.
		expect(
			rules.some((rule) => rule.properties.destinationPortRange === "22")
		).toBe(false);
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
		const id = SPEC.id;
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
		expect(
			Object.keys((patch?.body as { properties: object }).properties)
		).toEqual(["userData"]);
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
		expect(rules.map((rule) => rule.name)).toEqual(["in-tcp-8080", "in-icmp"]);
	});

	test("delete leaves nothing, and deleting again is a no-op", async () => {
		const { arm, vms } = world();
		await vms.create(SPEC, BOOT);
		expect(arm.resources.size).toBe(5);
		await vms.delete(SPEC);
		expect(arm.resources.size).toBe(0);
		const deletes = arm.calls.filter((call) => call.method === "DELETE");
		expect(deletes.map((call) => call.notFoundOk)).toEqual([
			true,
			true,
			true,
			true,
			true,
		]);
		expect(deletes[0]?.path).toEndWith("-vm");
		await vms.delete(SPEC);
		expect(await vms.exists(SPEC)).toBe(false);
		expect(await vms.powerState(SPEC)).toBeNull();
		expect(await vms.publicIpv4(SPEC)).toBeNull();
	});

	test("a half-created node (no VM) is cleaned up too", async () => {
		const { arm, vms } = world();
		arm.failWith = (request) =>
			request.path.endsWith("-vm") && request.method === "PUT"
				? new Error("SkuNotAvailable")
				: null;
		await expect(vms.create(SPEC, BOOT)).rejects.toThrow("SkuNotAvailable");
		expect(arm.resources.size).toBe(3);
		arm.failWith = null;
		await vms.delete(SPEC);
		expect(arm.resources.size).toBe(0);
	});
});
