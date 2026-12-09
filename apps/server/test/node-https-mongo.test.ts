import { describe, expect } from "bun:test";
import { Node } from "@alchemy/db/models/node.model";
import { PlatformLock } from "@alchemy/db/models/platform-lock.model";
import { NodeRequestSchema } from "@alchemy/shared/nodes";

import { INTERNET_CIDR, NODE_HTTPS_ENV } from "../src/config-node-https";
import { requestHash } from "../src/nodes/node-view";
import {
	FakeArm,
	nodeNsgAzureConfig,
	testAzureConfig,
} from "./helpers/fake-arm";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { MINUTE, stored } from "./helpers/node-guard";
import {
	connectAgent,
	FakeDns,
	NAME_DOMAIN,
	nameConfig,
	namedBody,
} from "./helpers/node-https";
import { azureWorld, testNodeApi, testWorkload } from "./helpers/node-world";

/**
 * HTTPS names of nodes on the fake Azure and a DNS in memory: a name only
 * for a request that asks for one (off without `NODE_HTTPS_DOMAIN`, and
 * off for every node that does not say `https: true`); the record written
 * once the VM has its address and before the node is reported running,
 * kept over stop, pointed again at start, and removed before the address
 * is given back; who opens 443 in each NSG mode; and what the node's
 * agent is told. The failures of the DNS are in
 * node-https-dns-failure-mongo.test.ts.
 */

const itMongo = registerMongoSuite({ models: [Node, PlatformLock] });

function world(
	options: {
		azure?: ReturnType<typeof testAzureConfig>;
		https?: ReturnType<typeof nameConfig> | null;
		ownDns?: boolean;
	} = {}
) {
	const azure = options.azure ?? testAzureConfig();
	const arm = new FakeArm(azure);
	const dns = new FakeDns(arm);
	const https = options.https === undefined ? nameConfig() : options.https;
	const w = azureWorld({
		arm,
		azure,
		dns: options.ownDns ? null : dns,
		https,
	});
	const create = async (idem: string, body: Record<string, unknown>) => {
		const response = await w.request("a1", idem, body);
		expect(response.status).toBe(201);
		const node = await w.view(response);
		await w.nodes.settle();
		return node;
	};
	const read = async (id: string) =>
		await w.view(await w.call("GET", `/nodes/${id}`));
	return { ...w, create, dns, read };
}

const vmPut = (arm: FakeArm, id: string) =>
	arm.log().indexOf(`PUT vm alch-ryu-${id}-vm`);

describe("HTTPS names: only where asked for", () => {
	itMongo(
		"no NODE_HTTPS_DOMAIN: no node has a name, and asking for one is a 422 with nothing stored or created",
		async () => {
			const w = world({ https: null });
			const plain = await w.create("idem-name-0001", {
				ports: [],
				workload: testWorkload(),
			});
			expect(plain.publicUrl).toBeNull();
			expect((await stored(plain.id)).hostname ?? null).toBeNull();
			w.arm.calls.length = 0;
			const asked = await w.request("a1", "idem-name-0002", namedBody());
			expect(asked.status).toBe(422);
			expect(
				((await asked.json()) as { error: { code: string } }).error.code
			).toBe("node_not_allowed");
			expect(await Node.countDocuments()).toBe(1);
			expect(w.arm.calls).toEqual([]);
			expect(w.dns.calls).toEqual([]);
		}
	);

	itMongo(
		"domain set, request without https (a workload reached through its own tunnel, ports []): no name, no DNS call, no front, no 443 rule",
		async () => {
			const w = world({ azure: nodeNsgAzureConfig() });
			const node = await w.create("idem-name-0003", {
				ports: [],
				workload: testWorkload(),
			});
			const kept = await stored(node.id);
			expect(kept.status).toBe("running");
			expect(kept.hostname ?? null).toBeNull();
			expect(node.publicUrl).toBeNull();
			expect((await w.read(node.id)).publicUrl).toBeNull();
			expect(w.dns.calls).toEqual([]);
			const agent = await connectAgent(w, node.id);
			expect(agent.workload?.https).toBeNull();
			expect(agent.workload?.env.RYU_CORS_ORIGINS).toBeUndefined();
			const nsg = w.arm.calls.find(
				(call) => call.method === "PUT" && call.path.endsWith("-nsg")
			)?.body as { properties: { securityRules: { name: string }[] } };
			expect(
				nsg.properties.securityRules.map((rule) => rule.name)
			).not.toContain("in-https-443");
			// Stop, start and release never touch the DNS either.
			await w.call("POST", `/nodes/${node.id}/stop`);
			await w.nodes.settle();
			await w.call("POST", `/nodes/${node.id}/start`);
			await w.nodes.settle();
			await w.call("DELETE", `/nodes/${node.id}`);
			await w.nodes.settle();
			expect((await stored(node.id)).status).toBe("released");
			expect(w.dns.calls).toEqual([]);
			agent.close();
		}
	);

	itMongo(
		"https needs a workload, and the front owns 443: both are refused before anything is stored",
		async () => {
			const w = world();
			const bare = await w.request("a1", "idem-name-0004", {
				https: true,
				ports: [],
			});
			expect(bare.status).toBe(400);
			const own = await w.request(
				"a1",
				"idem-name-0005",
				namedBody({
					ports: [{ port: 443, protocol: "tcp" }],
					workload: { ...testWorkload(), port: 443 },
				})
			);
			expect(own.status).toBe(422);
			expect(await Node.countDocuments()).toBe(0);
			expect(w.arm.calls).toEqual([]);
		}
	);

	itMongo(
		"https is part of the request: the same key with another answer to it is a conflict; false hashes as absent",
		async () => {
			const w = world();
			const first = await w.request("a1", "idem-name-0006", namedBody());
			expect(first.status).toBe(201);
			const again = await w.request("a1", "idem-name-0006", namedBody());
			expect(again.status).toBe(200);
			const other = await w.request(
				"a1",
				"idem-name-0006",
				namedBody({ https: false })
			);
			expect(other.status).toBe(409);
			await w.nodes.settle();
			const body = { accountId: "a1", kind: "ryu_node", ports: [] };
			const parsed = NodeRequestSchema.parse(body);
			expect(parsed.https).toBe(false);
			// A node stored before the field existed still answers its key.
			const { https: _https, ...legacy } = parsed;
			expect(requestHash(parsed)).toBe(requestHash(legacy as typeof parsed));
			expect(requestHash({ ...parsed, https: true })).not.toBe(
				requestHash(parsed)
			);
		}
	);
});

describe("HTTPS names: a named node's life", () => {
	itMongo(
		"the record is written after the VM has its address and before the node runs; subnet NSG mode writes no rule",
		async () => {
			const w = world();
			const response = await w.request("a1", "idem-name-0010", namedBody());
			expect(response.status).toBe(201);
			const requested = await w.view(response);
			const hostname = `${requested.id}.${NAME_DOMAIN}`;
			expect(requested.publicUrl).toBe(`https://${hostname}`);
			expect(requested.publicUrlReadyAt).toBeNull();
			// Nothing is in the DNS before the VM exists.
			expect(w.dns.calls.filter((call) => call.armCalls === 0)).toEqual([]);
			await w.nodes.settle();
			const kept = await stored(requested.id);
			expect(kept.status).toBe("running");
			expect(kept.dnsRecord).toBe(true);
			expect(w.dns.calls).toHaveLength(1);
			expect(w.dns.calls[0]).toMatchObject({
				hostname,
				ipv4: kept.ipv4,
				op: "upsert",
			});
			expect(w.dns.calls[0]?.armCalls).toBeGreaterThan(
				vmPut(w.arm, requested.id)
			);
			// AZURE_NODE_NSG=subnet: the operator's NSG decides, nothing here writes or reads one.
			expect(w.arm.log().filter((line) => line.includes(" nsg "))).toEqual([]);
			expect(w.arm.outOfScope).toEqual([]);
		}
	);

	itMongo(
		"AZURE_NODE_NSG=node: the node's own NSG opens 443 to NODE_HTTPS_SOURCES, apart from the gateway's ports",
		async () => {
			const w = world({ azure: nodeNsgAzureConfig() });
			const node = await w.create("idem-name-0011", namedBody());
			const nsg = w.arm.calls.find(
				(call) => call.method === "PUT" && call.path.endsWith("-nsg")
			)?.body as {
				properties: {
					securityRules: {
						name: string;
						properties: Record<string, unknown>;
					}[];
				};
			};
			const rule = nsg.properties.securityRules.find(
				(entry) => entry.name === "in-https-443"
			);
			expect(rule?.properties).toMatchObject({
				access: "Allow",
				destinationPortRange: "443",
				direction: "Inbound",
				protocol: "Tcp",
				sourceAddressPrefix: INTERNET_CIDR,
			});
			// No rule for port 80 exists in any mode.
			expect(
				nsg.properties.securityRules.filter(
					(entry) => entry.properties.destinationPortRange === "80"
				)
			).toEqual([]);
			expect((await stored(node.id)).status).toBe("running");
		}
	);

	itMongo(
		"the agent of a named node gets its front and the CORS env; its first handshake is the node's publicUrlReadyAt",
		async () => {
			const w = world({
				https: nameConfig({
					[NODE_HTTPS_ENV.acmeEmail]: "ops@example.com",
					[NODE_HTTPS_ENV.corsOrigins]: "https://chat.example.com",
				}),
			});
			const node = await w.create("idem-name-0012", namedBody());
			const agent = await connectAgent(w, node.id);
			expect(agent.workload?.https).toEqual({
				acmeCa: null,
				acmeEmail: "ops@example.com",
				certPem: null,
				host: `${node.id}.${NAME_DOMAIN}`,
				image: nameConfig().proxyImage,
				keyPem: null,
				tls: "acme",
			});
			expect(agent.workload?.env.RYU_CORS_ORIGINS).toBe(
				"https://chat.example.com"
			);
			// The workload's own port is not published: the front reaches it inside the node.
			expect(agent.workload?.publish).toEqual([]);
			await agent.report();
			expect((await w.read(node.id)).publicUrlReadyAt).toBeNull();
			const readyAt = Date.now();
			await agent.report({ httpsReadyAt: readyAt });
			const view = await w.read(node.id);
			expect(view.publicUrlReadyAt).toBe(new Date(readyAt).toISOString());
			expect(view.status).toBe("running");
			// The view never carries the front's settings or the DNS token.
			expect(JSON.stringify(view)).not.toContain("acme");
			agent.close();
		}
	);

	itMongo("a caller's own CORS env wins over the operator's", async () => {
		const w = world({
			https: nameConfig({
				[NODE_HTTPS_ENV.corsOrigins]: "https://chat.example.com",
			}),
		});
		const workload = testWorkload();
		const node = await w.create(
			"idem-name-0013",
			namedBody({
				workload: {
					...workload,
					env: {
						...workload.env,
						RYU_CORS_ORIGINS: "https://mine.example.com",
					},
				},
			})
		);
		const agent = await connectAgent(w, node.id);
		expect(agent.workload?.env.RYU_CORS_ORIGINS).toBe(
			"https://mine.example.com"
		);
		agent.close();
	});

	itMongo(
		"stop keeps the record, start points it again, release removes it before the VM and its address are deleted",
		async () => {
			const w = world();
			const node = await w.create("idem-name-0014", namedBody());
			const hostname = `${node.id}.${NAME_DOMAIN}`;
			await w.call("POST", `/nodes/${node.id}/stop`);
			await w.nodes.settle();
			expect((await stored(node.id)).status).toBe("stopped");
			expect(w.dns.ops()).toEqual(["upsert"]);
			expect(w.dns.records.get(hostname)).toBe("20.40.60.80");
			await w.call("POST", `/nodes/${node.id}/start`);
			await w.nodes.settle();
			expect((await stored(node.id)).status).toBe("running");
			expect(w.dns.ops()).toEqual(["upsert", "upsert"]);
			const startCall = w.arm
				.log()
				.lastIndexOf(`POST vm alch-ryu-${node.id}-vm/start`);
			expect(w.dns.calls[1]?.armCalls).toBeGreaterThan(startCall);
			const released = await w.call("DELETE", `/nodes/${node.id}`);
			expect(released.status).toBe(202);
			await w.nodes.settle();
			const after = await stored(node.id);
			expect(after.status).toBe("released");
			expect(after.dnsRecord).toBe(false);
			expect(w.dns.ops()).toEqual(["upsert", "upsert", "remove"]);
			expect(w.dns.records.size).toBe(0);
			const firstDelete = w.arm
				.log()
				.findIndex((line) => line.startsWith("DELETE"));
			expect(w.dns.calls[2]?.armCalls).toBeLessThanOrEqual(firstDelete);
			expect(w.arm.resources.size).toBe(0);
			// The released node still says where it was served.
			expect((await w.read(node.id)).publicUrl).toBe(`https://${hostname}`);
		}
	);

	itMongo(
		"the operator's own DNS (no Cloudflare token): the name is given, and the control plane touches no DNS",
		async () => {
			const w = world({
				https: nameConfig({
					[NODE_HTTPS_ENV.cloudflareToken]: undefined,
					[NODE_HTTPS_ENV.cloudflareZoneId]: undefined,
				}),
				ownDns: true,
			});
			const node = await w.create("idem-name-0015", namedBody());
			expect(node.publicUrl).toBe(`https://${node.id}.${NAME_DOMAIN}`);
			const kept = await stored(node.id);
			expect(kept.status).toBe("running");
			expect(kept.dnsRecord ?? false).toBe(false);
			await w.call("DELETE", `/nodes/${node.id}`);
			await w.nodes.settle();
			expect((await stored(node.id)).status).toBe("released");
			expect(w.dns.calls).toEqual([]);
		}
	);

	itMongo(
		"a healthy workload whose name never answers fails the node after the deadline, and recovers once it does",
		async () => {
			const w = world();
			const node = await w.create("idem-name-0016", namedBody());
			const plain = await w.create("idem-name-0017", {
				ports: [],
				workload: testWorkload(),
			});
			const agent = await connectAgent(w, node.id);
			const other = await connectAgent(w, plain.id);
			await agent.report();
			await other.report();
			const late = new Date(
				Date.now() + testNodeApi().workloadDeadlineMs + MINUTE
			);
			await w.nodes.sweep(late);
			const failed = await w.read(node.id);
			expect(failed.status).toBe("failed");
			expect(failed.errorCode).toBe("https_unavailable");
			// A node without a name is not held to a name's deadline.
			expect((await w.read(plain.id)).status).toBe("running");
			await agent.report({ httpsReadyAt: Date.now() });
			const back = await w.read(node.id);
			expect(back.status).toBe("running");
			expect(back.errorCode).toBeNull();
			agent.close();
			other.close();
		}
	);
});
