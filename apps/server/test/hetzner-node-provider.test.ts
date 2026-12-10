import { describe, expect, test } from "bun:test";
import { HetznerApiError } from "@alchemy/infra/hetzner-api";
import { hetznerVolumeDevice } from "@alchemy/infra/hetzner-node-boot";
import {
	type HetznerNodeConfig,
	parseHetznerNodeConfig,
} from "../src/config-hetzner-nodes";
import { HetznerNodeProvider } from "../src/nodes/hetzner-node-provider";
import {
	HetznerActionError,
	HetznerNodes,
	hetznerNodeFirewallRules,
} from "../src/nodes/hetzner-nodes";
import { nodeFailureOf } from "../src/nodes/node-errors";
import type { ProviderNode } from "../src/nodes/node-provider";
import { nodeProvidersFor } from "../src/nodes/node-wiring";
import { FakeHetzner } from "./helpers/fake-hetzner";

/**
 * The Hetzner node provider against Hetzner faked at HTTP: create gives a
 * node a server, a Volume, a kept Primary IPv4 and a Firewall open to the
 * gateway only; stop deletes the server and keeps the rest (nothing billed
 * for compute); start boots a new server with a fresh token on the same
 * Volume and address; delete leaves nothing.
 */

const SHA = "c".repeat(64);
const GATEWAY = "198.51.100.7/32";
const ENV = {
	NODE_HETZNER_AGENT_BUNDLE_SHA256: SHA,
	NODE_HETZNER_AGENT_BUNDLE_URL: "https://downloads.example.com/agent.js",
	NODE_HETZNER_INBOUND_SOURCES: GATEWAY,
	NODE_HETZNER_LOCATION: "nbg1",
	NODE_HETZNER_LOCATIONS: "fsn1",
	NODE_HETZNER_SERVER_TYPE: "cx22",
	NODE_HETZNER_SERVER_TYPES: "cpx21",
	NODE_HETZNER_TOKEN: "hetzner-token-not-real",
};

const testConfig = (env: Record<string, unknown> = {}): HetznerNodeConfig => {
	const config = parseHetznerNodeConfig({ ...ENV, ...env });
	if (!config) {
		throw new Error("the test env did not configure Hetzner nodes");
	}
	return config;
};

function world(env: Record<string, unknown> = {}) {
	const hetzner = new FakeHetzner();
	const config = testConfig(env);
	const provider = new HetznerNodeProvider({
		cloud: new HetznerNodes({
			client: {
				baseUrl: "https://hetzner.invalid/v1",
				fetch: hetzner.fetch,
				token: config.token,
			},
			sleep: () => Promise.resolve(),
		}),
		controlPlaneUrl: "https://api.example.com",
		hetzner: config,
		sshKeys: null,
	});
	const node: ProviderNode = {
		https: null,
		id: "65f0000000000000000000aa",
		kind: "ryu_node",
		ports: [{ port: 7980, protocol: "tcp" }],
		...provider.placement(undefined, undefined),
		tags: { team: "a b" },
	};
	return { hetzner, node, provider };
}

const only = <T>(map: Map<number, T>): T => {
	expect(map.size).toBe(1);
	return [...map.values()][0] as T;
};

describe("Hetzner node config", () => {
	test("unset is off; partly set names what is missing", () => {
		expect(parseHetznerNodeConfig({})).toBeNull();
		expect(() => parseHetznerNodeConfig({ NODE_HETZNER_TOKEN: "x" })).toThrow(
			"also set NODE_HETZNER_LOCATION, NODE_HETZNER_SERVER_TYPE, NODE_HETZNER_AGENT_BUNDLE_URL, NODE_HETZNER_AGENT_BUNDLE_SHA256"
		);
	});

	test("defaults and the allow-lists start with the defaults", () => {
		const config = testConfig();
		expect(config.image).toBe("ubuntu-24.04");
		expect(config.volumeGb).toBe(10);
		expect(config.locations).toEqual(["nbg1", "fsn1"]);
		expect(config.serverTypes).toEqual(["cx22", "cpx21"]);
		expect(config.inboundSources).toEqual([GATEWAY]);
		expect(
			testConfig({ NODE_HETZNER_INBOUND_SOURCES: "10.0.0.0/8" }).inboundSources
		).toEqual(["10.0.0.0/8"]);
		expect(testConfig({ NODE_HETZNER_VOLUME_GB: 40 }).volumeGb).toBe(40);
	});

	test("malformed values fail the boot, naming the variable", () => {
		const cases: [Record<string, unknown>, string][] = [
			[{ NODE_HETZNER_LOCATION: "Nuremberg" }, "NODE_HETZNER_LOCATION"],
			[{ NODE_HETZNER_SERVER_TYPES: "big one" }, "NODE_HETZNER_SERVER_TYPE"],
			[{ NODE_HETZNER_VOLUME_GB: "5" }, "NODE_HETZNER_VOLUME_GB"],
			[{ NODE_HETZNER_VOLUME_GB: "10.5" }, "NODE_HETZNER_VOLUME_GB"],
			[{ NODE_HETZNER_INBOUND_SOURCES: "0.0.0.0/0" }, "never wider than /8"],
			[{ NODE_HETZNER_INBOUND_SOURCES: "8.0.0.0/7" }, "never wider than /8"],
			[{ NODE_HETZNER_AGENT_BUNDLE_URL: "http://x.example/a" }, "https"],
			[{ NODE_HETZNER_AGENT_BUNDLE_SHA256: "abc" }, "64 hex"],
			[{ NODE_HETZNER_IMAGE: "Ubuntu 24" }, "NODE_HETZNER_IMAGE"],
		];
		for (const [env, message] of cases) {
			expect(() => testConfig(env)).toThrow(message);
		}
	});

	test("the wiring registers Hetzner after Azure when it is configured", () => {
		const { provider } = world();
		const providers = nodeProvidersFor(
			{
				azure: null,
				hetznerNodes: testConfig(),
				publicApiUrl: "https://api.example.com",
				sshKeys: null,
			},
			{
				azureVms: null,
				hetznerNodes: new HetznerNodes({ client: { token: "t" } }),
			}
		);
		expect(providers.map((entry) => entry.name)).toEqual([provider.name]);
	});
});

describe("HetznerNodeProvider", () => {
	test("placement: the defaults, and nothing outside the allow-lists", () => {
		const { provider } = world();
		expect(provider.placement(undefined, undefined)).toEqual({
			region: "nbg1",
			size: "cx22",
		});
		expect(provider.placement("cpx21", "fsn1")).toEqual({
			region: "fsn1",
			size: "cpx21",
		});
		expect(() => provider.placement("cx52", undefined)).toThrow(
			"Size cx52 is not allowed"
		);
		expect(() => provider.placement(undefined, "ash")).toThrow(
			"Region ash is not allowed"
		);
	});

	test("create: server, Volume, kept IPv4 and a Firewall open to the gateway only", async () => {
		const { hetzner, node, provider } = world();
		const { ipv4 } = await provider.create(node, { agentToken: "token-one" });
		const server = only(hetzner.servers);
		const volume = only(hetzner.volumes);
		const ip = only(hetzner.primaryIps);
		const firewall = only(hetzner.firewalls);
		expect(ipv4).toBe(ip.ip);
		expect(ip.autoDelete).toBe(false);
		expect(server.serverType).toBe("cx22");
		expect(server.location).toBe("nbg1");
		expect(server.volumes).toEqual([volume.id]);
		expect(server.firewalls).toEqual([firewall.id]);
		expect(volume).toMatchObject({
			format: "ext4",
			location: "nbg1",
			size: 10,
		});
		expect(firewall.rules).toEqual([
			{
				description: "node tcp 7980",
				direction: "in",
				port: "7980",
				protocol: "tcp",
				source_ips: [GATEWAY],
			},
		]);
		// The token reaches the server in its user_data, with the Volume's device.
		expect(server.userData).toContain("AGENT_TOKEN=token-one");
		expect(server.userData).toContain("AGENT_ROLE=node");
		expect(server.userData).toContain(hetznerVolumeDevice(volume.id));
		// Alchemy's labels only: caller tag values are not valid Hetzner labels.
		for (const resource of [server, volume, ip, firewall]) {
			expect(resource.labels).toEqual({
				"alchemy-managed": "node",
				"alchemy-node-id": node.id,
				"alchemy-node-kind": "ryu_node",
			});
		}
		// The token is never in a request other than the server's user_data.
		const others = hetzner.requests.filter(
			(request) => !(request.method === "POST" && request.path === "/servers")
		);
		expect(JSON.stringify(others)).not.toContain("token-one");
	});

	test("without inbound sources the Firewall has no rule (nothing reaches the node)", async () => {
		const { hetzner, node, provider } = world({
			NODE_HETZNER_INBOUND_SOURCES: "",
		});
		await provider.create(node, { agentToken: "token-one" });
		expect(only(hetzner.firewalls).rules).toEqual([]);
	});

	test("a named node's Firewall opens 443 to the HTTPS sources, next to the gateway's ports; single addresses become /32", async () => {
		const { hetzner, node, provider } = world({
			NODE_HETZNER_INBOUND_SOURCES: "198.51.100.7",
		});
		const https = { port: 443, sources: ["0.0.0.0/0"] };
		await provider.create({ ...node, https }, { agentToken: "token-one" });
		expect(only(hetzner.firewalls).rules).toEqual([
			{
				description: "node https 443",
				direction: "in",
				port: "443",
				protocol: "tcp",
				source_ips: ["0.0.0.0/0"],
			},
			{
				description: "node tcp 7980",
				direction: "in",
				port: "7980",
				protocol: "tcp",
				source_ips: [GATEWAY],
			},
		]);
		// The front's rule does not depend on the gateway's sources, and a narrowed 443 is kept narrow.
		expect(
			hetznerNodeFirewallRules({
				https: { port: 443, sources: ["203.0.113.0/24", "198.51.100.9"] },
				ports: node.ports,
				sources: [],
			})
		).toEqual([
			{
				description: "node https 443",
				direction: "in",
				port: "443",
				protocol: "tcp",
				source_ips: ["203.0.113.0/24", "198.51.100.9/32"],
			},
		]);
	});

	test("stop deletes the server and keeps the Volume and the address; start brings both back with a new token", async () => {
		const { hetzner, node, provider } = world();
		const first = await provider.create(node, { agentToken: "token-one" });
		const ipId = only(hetzner.primaryIps).id;
		const volumeId = only(hetzner.volumes).id;
		await provider.stop(node);
		expect(hetzner.servers.size).toBe(0);
		expect([...hetzner.volumes.keys()]).toEqual([volumeId]);
		expect([...hetzner.primaryIps.keys()]).toEqual([ipId]);
		const shutdown = hetzner.requests.findIndex((request) =>
			request.path.endsWith("/actions/shutdown")
		);
		const removed = hetzner.requests.findIndex(
			(request) =>
				request.method === "DELETE" && request.path.startsWith("/servers/")
		);
		expect(shutdown).toBeGreaterThan(-1);
		expect(shutdown).toBeLessThan(removed);
		// Stopping a stopped node does nothing.
		await provider.stop(node);
		const again = await provider.start(node, { agentToken: "token-two" });
		const server = only(hetzner.servers);
		expect(again.ipv4).toBe(first.ipv4);
		expect(server.ipv4Id).toBe(ipId);
		expect(server.volumes).toEqual([volumeId]);
		expect(server.datacenter).toBe(only(hetzner.primaryIps).datacenter);
		expect(server.userData).toContain("AGENT_TOKEN=token-two");
		expect(server.userData).not.toContain("token-one");
	});

	test("create again replaces a server left with an older token", async () => {
		const { hetzner, node, provider } = world();
		await provider.create(node, { agentToken: "token-one" });
		const before = only(hetzner.servers).id;
		await provider.create(node, { agentToken: "token-two" });
		const server = only(hetzner.servers);
		expect(server.id).not.toBe(before);
		expect(server.userData).toContain("AGENT_TOKEN=token-two");
		expect(hetzner.volumes.size).toBe(1);
		expect(hetzner.firewalls.size).toBe(1);
		expect(hetzner.primaryIps.size).toBe(1);
	});

	test("delete leaves nothing that can bill, and a second delete is a no-op", async () => {
		const { hetzner, node, provider } = world();
		await provider.create(node, { agentToken: "token-one" });
		await provider.delete(node);
		expect(hetzner.servers.size).toBe(0);
		expect(hetzner.volumes.size).toBe(0);
		expect(hetzner.primaryIps.size).toBe(0);
		expect(hetzner.firewalls.size).toBe(0);
		await provider.delete(node);
	});

	test("a failed Hetzner action fails the create with Hetzner's code", async () => {
		const { hetzner, node, provider } = world();
		hetzner.failNextAction = "resource_unavailable";
		await expect(
			provider.create(node, { agentToken: "token-one" })
		).rejects.toThrow("resource_unavailable");
	});

	test("Hetzner's limit and capacity codes become quota_exceeded and capacity_unavailable", () => {
		const api = (code: string) =>
			new HetznerApiError(
				`Hetzner POST /servers failed: 403 {"error":{"code":"${code}","message":"x"}}`,
				403
			);
		expect(nodeFailureOf(api("resource_limit_exceeded")).code).toBe(
			"quota_exceeded"
		);
		expect(nodeFailureOf(api("placement_error")).code).toBe(
			"capacity_unavailable"
		);
		expect(
			nodeFailureOf(new HetznerActionError("resource_unavailable", "x")).code
		).toBe("capacity_unavailable");
		expect(nodeFailureOf(api("invalid_input")).code).toBe("internal");
	});
});
