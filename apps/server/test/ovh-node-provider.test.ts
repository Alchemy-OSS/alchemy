import { describe, expect, test } from "bun:test";
import { type OvhConfig, parseOvhConfig } from "../src/config-ovh";
import { nodeFailureOf } from "../src/nodes/node-errors";
import type { ProviderNode } from "../src/nodes/node-provider";
import { nodeProvidersFor } from "../src/nodes/node-wiring";
import {
	OvhNodeProvider,
	ovhNodeInboundRules,
	ovhNodeNames,
} from "../src/nodes/ovh-node-provider";
import {
	FAKE_OVH_KEYS,
	FakeOvh,
	FAKE_OVH_GATEWAY as GATEWAY,
	OVH_TEST_ENV,
} from "./helpers/fake-ovh";

/**
 * The OVH node provider against OVH faked at HTTP: create gives a node an
 * instance with a blank volume attached and an inbound filter open to the
 * gateway only; stop deletes the instance and keeps the volume (OVH bills
 * an instance that is shut off); start boots a new instance with a fresh
 * token on the same volume; delete leaves nothing. A full quota or a
 * flavor out of stock is refused with its own code before an instance is
 * created.
 */

const testConfig = (env: Record<string, unknown> = {}): OvhConfig => {
	const config = parseOvhConfig({ ...OVH_TEST_ENV, ...env });
	if (!config) {
		throw new Error("the test env did not configure OVH");
	}
	return config;
};

function world(env: Record<string, unknown> = {}) {
	const ovh = new FakeOvh();
	const config = testConfig(env);
	const provider = new OvhNodeProvider({
		cloud: ovh.nodes(),
		controlPlaneUrl: "https://api.example.com",
		ovh: config,
		sshKeys: null,
	});
	const node: ProviderNode = {
		https: null,
		id: "65f0000000000000000000bb",
		kind: "ryu_node",
		ports: [{ port: 7980, protocol: "tcp" }],
		...provider.placement(undefined, undefined),
		tags: { team: "a b" },
	};
	return { node, ovh, provider };
}

const only = <T>(map: Map<string, T>): T => {
	expect(map.size).toBe(1);
	return [...map.values()][0] as T;
};

describe("OVH node provider", () => {
	test("placement: the defaults, and only the allowed sizes and regions", () => {
		const { node, provider } = world();
		expect(node.region).toBe("gra11");
		expect(node.size).toBe("b2-7");
		expect(provider.placement(undefined, "waw1").region).toBe("waw1");
		expect(() => provider.placement("b2-15", undefined)).toThrow(
			"Size b2-15 is not allowed (allowed: b2-7)"
		);
		expect(() => provider.placement(undefined, "bhs5")).toThrow(
			"Region bhs5 is not allowed (allowed: gra11, waw1)"
		);
	});

	test("create: a blank volume, then an active instance with it attached and the gateway-only filter", async () => {
		const { node, ovh, provider } = world();
		const result = await provider.create(node, { agentToken: "tok-ovh-1" });
		expect(result).toEqual({ ipv4: "203.0.113.10" });
		const names = ovhNodeNames(node.id);
		const volume = only(ovh.volumes);
		const instance = only(ovh.instances);
		expect(volume).toMatchObject({
			attachedTo: [instance.id],
			name: names.volume,
			region: "GRA11",
			size: 10,
			type: "high-speed",
		});
		expect(instance).toMatchObject({
			name: names.instance,
			region: "GRA11",
			status: "ACTIVE",
		});
		const created = ovh.calls.find(
			(call) => call.method === "POST" && call.path === "/instance"
		);
		expect(created?.body).toMatchObject({
			flavorId: "flavor-b2-7",
			imageId: "image-ubuntu",
			monthlyBilling: false,
		});
		// The VM's own filter: the node port from the gateway, then DROP.
		expect(instance.userData).toContain("AGENT_TOKEN=tok-ovh-1");
		expect(instance.userData).toContain(
			`--ctorigdstport 7980 -s ${GATEWAY} -j RETURN`
		);
		expect(instance.userData).toContain("-A ALCHEMY-INBOUND -j DROP");
		expect(instance.userData).toContain(`virtio-${volume.id.slice(0, 20)}`);
		// No credential of the OVH account ever reaches a VM.
		for (const secret of Object.values(FAKE_OVH_KEYS)) {
			expect(instance.userData).not.toContain(secret);
		}
	});

	test("stop keeps the volume; start boots a new instance with a fresh token on it; delete leaves nothing", async () => {
		const { node, ovh, provider } = world();
		await provider.create(node, { agentToken: "tok-ovh-1" });
		const volumeId = only(ovh.volumes).id;
		const firstId = only(ovh.instances).id;

		await provider.stop(node);
		expect(ovh.instances.size).toBe(0);
		expect(only(ovh.volumes)).toMatchObject({
			attachedTo: [],
			id: volumeId,
			status: "available",
		});
		await provider.stop(node);

		await provider.start(node, { agentToken: "tok-ovh-2" });
		const second = only(ovh.instances);
		expect(second.id).not.toBe(firstId);
		expect(second.userData).toContain("AGENT_TOKEN=tok-ovh-2");
		expect(second.userData).not.toContain("tok-ovh-1");
		expect(only(ovh.volumes)).toMatchObject({
			attachedTo: [second.id],
			id: volumeId,
		});

		await provider.delete(node);
		expect(ovh.instances.size).toBe(0);
		expect(ovh.volumes.size).toBe(0);
		await provider.delete(node);
	});

	test("a half-done create completes: the left instance (old token) is replaced", async () => {
		const { node, ovh, provider } = world();
		ovh.failures.set("POST /volume/volume-00000001-0000-0000/attach", {
			message: "busy",
			status: 500,
		});
		await expect(
			provider.create(node, { agentToken: "tok-ovh-1" })
		).rejects.toThrow(
			"OVH POST /volume/volume-00000001-0000-0000/attach failed"
		);
		expect(only(ovh.instances).userData).toContain("tok-ovh-1");

		await provider.create(node, { agentToken: "tok-ovh-2" });
		const instance = only(ovh.instances);
		expect(instance.userData).toContain("AGENT_TOKEN=tok-ovh-2");
		expect(only(ovh.volumes).attachedTo).toEqual([instance.id]);
	});

	test("a full project quota is quota_exceeded, before an instance is created", async () => {
		const { node, ovh, provider } = world();
		ovh.quotas = [
			{
				instance: {
					maxCores: 4,
					maxInstances: 10,
					usedCores: 4,
					usedInstances: 2,
				},
				region: "GRA11",
				volume: null,
			},
		];
		const error = await provider
			.create(node, { agentToken: "tok-ovh-1" })
			.catch((caught) => caught);
		expect(nodeFailureOf(error)).toEqual({
			code: "quota_exceeded",
			message: "OVH project quota reached in gra11: vCPUs 4/4",
		});
		expect(ovh.instances.size).toBe(0);
	});

	test("a flavor out of stock is capacity_unavailable", async () => {
		const { node, ovh, provider } = world();
		for (const flavor of ovh.flavors) {
			flavor.available = flavor.name !== "b2-7";
		}
		const error = await provider
			.create(node, { agentToken: "tok-ovh-1" })
			.catch((caught) => caught);
		expect(nodeFailureOf(error).code).toBe("capacity_unavailable");
		expect(String(error)).toContain("unavailable in this location");
		expect(ovh.instances.size).toBe(0);
	});
});

describe("OVH node inbound rules", () => {
	const node = {
		https: null,
		ports: [
			{ port: 7980, protocol: "tcp" as const },
			{ port: 7981, protocol: "udp" as const },
		],
	};

	test("each port from the gateway only, IPv4 only", () => {
		expect(ovhNodeInboundRules(node, [GATEWAY])).toEqual([
			{ ipv6Everyone: false, port: 7980, protocol: "tcp", sources: [GATEWAY] },
			{ ipv6Everyone: false, port: 7981, protocol: "udp", sources: [GATEWAY] },
		]);
	});

	test("no gateway sources: nothing open but the HTTPS front of a named node", () => {
		expect(ovhNodeInboundRules(node, [])).toEqual([]);
		const named = {
			...node,
			https: { port: 443, sources: ["203.0.113.0/24"] },
		};
		expect(ovhNodeInboundRules(named, [])).toEqual([
			{
				ipv6Everyone: false,
				port: 443,
				protocol: "tcp",
				sources: ["203.0.113.0/24"],
			},
		]);
	});
});

describe("OVH node wiring", () => {
	const base = {
		azure: null,
		hetznerNodes: null,
		publicApiUrl: "https://api.example.com",
		sshKeys: null,
	};

	test("OVH is a node provider only with its config and its client", () => {
		const ovh = new FakeOvh();
		const config = testConfig();
		const clouds = { azureVms: null, hetznerNodes: null };
		expect(
			nodeProvidersFor(
				{ ...base, ovh: config },
				{ ...clouds, ovhNodes: ovh.nodes() }
			).map((provider) => provider.name)
		).toEqual(["ovh"]);
		expect(nodeProvidersFor({ ...base, ovh: config }, clouds)).toEqual([]);
		expect(
			nodeProvidersFor(
				{ ...base, ovh: null },
				{ ...clouds, ovhNodes: ovh.nodes() }
			)
		).toEqual([]);
	});
});
