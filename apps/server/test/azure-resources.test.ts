import { describe, expect, test } from "bun:test";
import { createPublicKey } from "node:crypto";

import { azureNames } from "../src/nodes/azure-resources";
import { throwawaySshPublicKey } from "../src/nodes/azure-ssh-key";
import type { NodeSpec } from "../src/nodes/node-spec";
import { INTERNET_SOURCE, nsgRules } from "../src/nodes/nsg-rules";

/**
 * What a node's Azure resources are called, the rules of a node's own
 * network security group (`AZURE_NODE_NSG=node`) and the admin key Azure
 * insists on. No Azure call is made here; AzureVms has its own file
 * (azure-vm.test.ts).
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
		// A node with an HTTPS name: 443 from the HTTPS sources, before the ports.
		const named = nsgRules({
			...SPEC,
			https: { port: 443, sources: ["0.0.0.0/0"] },
			ports: [],
		});
		expect(named[0]).toMatchObject({
			name: "in-https-443",
			properties: {
				access: "Allow",
				destinationPortRange: "443",
				priority: 900,
				protocol: "Tcp",
				sourceAddressPrefix: "0.0.0.0/0",
			},
		});
		expect(named).toHaveLength(4);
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

	test("a game server denies its virtual network after every allow; a Ryu node does not", () => {
		const denies = (spec: NodeSpec) =>
			nsgRules(spec)
				.filter(
					(rule) =>
						rule.properties.direction === "Inbound" &&
						rule.properties.access === "Deny"
				)
				.map((rule) => rule.properties);
		for (const sources of [[], [INTERNET_SOURCE]]) {
			expect(denies({ ...SPEC, kind: "game_server", sources })).toEqual([
				expect.objectContaining({
					destinationPortRange: "*",
					priority: 4096,
					protocol: "*",
					sourceAddressPrefix: "VirtualNetwork",
				}),
			]);
		}
		expect(denies(SPEC)).toEqual([]);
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
