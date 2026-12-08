import { describe, expect } from "bun:test";
import { Node } from "@alchemy/db/models/node.model";

import { DEFAULT_LIMIT_MAX } from "../src/config-nodes";
import { WorkloadSealer } from "../src/nodes/node-workload";
import { testAzureConfig } from "./helpers/fake-arm";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	azureWorld,
	imageAt,
	SECRET_VALUE,
	TEST_SECRETS,
	TUNNEL_SECRET,
	testNodeApi,
	testWorkload,
} from "./helpers/node-world";

/**
 * Workloads, caps, tags, regions and the service cap on the internal node
 * API, end to end with Azure faked at the HTTP boundary: the workload is
 * stored with its env sealed and never answered; images must be pinned by
 * digest; the port is only published through `ports`; limits are bounded
 * by the config; caller tags land on every Azure resource next to
 * `alchemy-managed`; a region outside `AZURE_REGIONS` is refused and one
 * inside gets its own subnet; `AZURE_NODE_PUBLIC_IP=false` makes a node
 * without a public IPv4; `NODE_API_MAX_LIVE` caps a service; PATCH moves
 * the image and keeps the data path.
 */

const itMongo = registerMongoSuite({ models: [Node] });

const EU_SUBNET =
	"/subscriptions/00000000-0000-4000-8000-000000000001/resourceGroups/alchemy-nodes/providers/Microsoft.Network/virtualNetworks/eu-vnet/subnets/nodes";

describe("internal node API: workload", () => {
	itMongo(
		"a workload is stored sealed and answered without its env",
		async () => {
			const { call, nodes, request, view } = azureWorld();
			const response = await request("a1", "idem-wl-0001", {
				ports: [],
				workload: testWorkload(),
			});
			expect(response.status).toBe(201);
			const text = await response.text();
			expect(text).not.toContain(SECRET_VALUE);
			expect(text).not.toContain(TUNNEL_SECRET);
			const created = JSON.parse(text).node;
			expect(created.workload).toEqual({
				healthyAt: null,
				image: imageAt("ryu-core", "a"),
				restarts: 0,
				state: "pending",
			});
			expect(created.limits).toEqual(DEFAULT_LIMIT_MAX);
			await nodes.settle();
			for (const path of [`/nodes/${created.id}`, "/nodes?accountId=a1"]) {
				const body = await (await call("GET", path)).text();
				expect(body).not.toContain(SECRET_VALUE);
				expect(body).not.toContain("sealedEnv");
			}
			const raw = JSON.stringify(await Node.findById(created.id).lean());
			expect(raw).not.toContain(SECRET_VALUE);
			expect(raw).not.toContain(TUNNEL_SECRET);
			const doc = await Node.findById(created.id).lean();
			const opened = new WorkloadSealer(TEST_SECRETS).forAgent(
				doc as NonNullable<typeof doc>
			);
			expect(opened?.env.RYU_BOOTSTRAP_KEY).toBe(SECRET_VALUE);
			expect((await view(await call("GET", `/nodes/${created.id}`))).status).toBe(
				"running"
			);
		}
	);

	itMongo(
		"an image without a digest, a bad env, a foreign port or a bad path is a 400 that echoes no value",
		async () => {
			const { request } = azureWorld();
			const bad = [
				{ ...testWorkload(), image: "ghcr.io/example/ryu-core:latest" },
				{ ...testWorkload(), env: { lower_case: "x" } },
				{ ...testWorkload(), env: { MULTI: `${SECRET_VALUE}\nline` } },
				{ ...testWorkload(), dataPath: "/var/../etc" },
				{
					...testWorkload(),
					sidecars: [{ ...testWorkload().sidecars[0], name: "workload" }],
				},
			];
			for (const [index, workload] of bad.entries()) {
				const response = await request("a1", `idem-bad-000${index}`, {
					ports: [],
					workload,
				});
				expect(response.status).toBe(400);
				expect(await response.text()).not.toContain(SECRET_VALUE);
			}
			const foreignPort = await request("a1", "idem-bad-port", {
				ports: [{ port: 22, protocol: "tcp" }],
				workload: testWorkload(),
			});
			expect(foreignPort.status).toBe(400);
			expect(await Node.countDocuments()).toBe(0);
		}
	);

	itMongo(
		"the workload is part of the idempotency hash",
		async () => {
			const { nodes, request } = azureWorld();
			const body = { ports: [], workload: testWorkload() };
			expect((await request("a1", "idem-wlh-0001", body)).status).toBe(201);
			expect((await request("a1", "idem-wlh-0001", body)).status).toBe(200);
			const other = {
				ports: [],
				workload: {
					...testWorkload(),
					env: { RYU_BOOTSTRAP_KEY: "another-secret-value" },
				},
			};
			expect((await request("a1", "idem-wlh-0001", other)).status).toBe(409);
			await nodes.settle();
		}
	);

	itMongo("limits above the config's maximum are a 422", async () => {
		const { request, view } = azureWorld();
		const over = await request("a1", "idem-lim-0001", {
			limits: { memoryMb: DEFAULT_LIMIT_MAX.memoryMb + 1 },
			ports: [],
			workload: testWorkload(),
		});
		expect(over.status).toBe(422);
		expect(await over.json()).toMatchObject({
			error: { code: "node_not_allowed" },
		});
		const within = await view(
			await request("a1", "idem-lim-0002", {
				limits: { cpuPercent: 50, egressGbPerMonth: 5 },
				ports: [],
				workload: testWorkload(),
			})
		);
		expect(within.limits).toEqual({
			...DEFAULT_LIMIT_MAX,
			cpuPercent: 50,
			egressGbPerMonth: 5,
		});
	});

	itMongo(
		"PATCH moves the image, keeps the data path and is a no-op for the same image",
		async () => {
			const { call, nodes, request, view } = azureWorld();
			const node = await view(
				await request("a1", "idem-patch-0001", {
					ports: [],
					workload: testWorkload(),
				})
			);
			await nodes.settle();
			const next = imageAt("ryu-core", "b");
			const patched = await call("PATCH", `/nodes/${node.id}`, {
				body: { workload: { image: next } },
			});
			expect(patched.status).toBe(200);
			expect((await view(patched)).workload).toMatchObject({
				healthyAt: null,
				image: next,
				state: "pending",
			});
			const doc = await Node.findById(node.id).lean();
			expect(doc?.workload).toMatchObject({
				dataPath: "/var/lib/ryu",
				generation: 1,
			});
			expect(doc?.workload?.since).toBeInstanceOf(Date);
			await call("PATCH", `/nodes/${node.id}`, {
				body: { workload: { image: next } },
			});
			expect((await Node.findById(node.id).lean())?.workload?.generation).toBe(
				1
			);
			const tag = await call("PATCH", `/nodes/${node.id}`, {
				body: { workload: { image: "ghcr.io/example/ryu-core:2" } },
			});
			expect(tag.status).toBe(400);
		}
	);

	itMongo("PATCH of a node without a workload is a 409", async () => {
		const { call, nodes, request, view } = azureWorld();
		const node = await view(await request("a1", "idem-patch-0002"));
		await nodes.settle();
		const response = await call("PATCH", `/nodes/${node.id}`, {
			body: { workload: { image: imageAt("ryu-core", "b") } },
		});
		expect(response.status).toBe(409);
		expect(await response.json()).toMatchObject({
			error: { code: "node_state_conflict" },
		});
	});
});

describe("internal node API: tags, regions, public IP, service cap", () => {
	itMongo(
		"caller tags land on every Azure resource next to alchemy-managed",
		async () => {
			const { arm, nodes, request, view } = azureWorld();
			const node = await view(
				await request("a1", "idem-tags-0001", {
					tags: { "ryu-basis": "trial", "ryu-account": "a1" },
				})
			);
			expect(node.tags).toEqual({ "ryu-account": "a1", "ryu-basis": "trial" });
			await nodes.settle();
			expect(arm.resources.size).toBeGreaterThan(0);
			for (const [path, resource] of arm.resources) {
				if (path.includes("/disks/")) {
					continue;
				}
				expect(resource.tags).toMatchObject({
					"alchemy-managed": "true",
					"ryu-basis": "trial",
				});
			}
			const reserved = await request("a1", "idem-tags-0002", {
				tags: { "alchemy-managed": "false" },
			});
			expect(reserved.status).toBe(400);
			const many = await request("a1", "idem-tags-0003", {
				tags: Object.fromEntries(
					["a", "b", "c", "d", "e", "f"].map((name) => [name, "x"])
				),
			});
			expect(many.status).toBe(400);
		}
	);

	itMongo(
		"a region outside AZURE_REGIONS is refused; one inside uses its own subnet",
		async () => {
			const azure = testAzureConfig({
				regions: new Map([
					["southeastasia", testAzureConfig().subnetId],
					["westeurope", EU_SUBNET],
				]),
			});
			const { arm, nodes, request, view } = azureWorld({ azure });
			const refused = await request("a1", "idem-region-0001", {
				region: "eastus",
			});
			expect(refused.status).toBe(422);
			const node = await view(
				await request("a1", "idem-region-0002", { region: "westeurope" })
			);
			expect(node.region).toBe("westeurope");
			await nodes.settle();
			expect(arm.resource("-vm")?.location).toBe("westeurope");
			const nic = arm.resource("-nic")?.properties as {
				ipConfigurations: { properties: { subnet: { id: string } } }[];
			};
			expect(nic.ipConfigurations[0]?.properties.subnet.id).toBe(EU_SUBNET);
		}
	);

	itMongo(
		"AZURE_NODE_PUBLIC_IP=false: no public IP resource, no address",
		async () => {
			const azure = testAzureConfig({ nodePublicIp: false });
			const { arm, call, nodes, request, view } = azureWorld({ azure });
			const node = await view(await request("a1", "idem-noip-0001"));
			await nodes.settle();
			expect(arm.resource("-ip")).toBeUndefined();
			const nic = arm.resource("-nic")?.properties as {
				ipConfigurations: { properties: Record<string, unknown> }[];
			};
			expect(nic.ipConfigurations[0]?.properties.publicIPAddress).toBe(
				undefined
			);
			const running = await view(await call("GET", `/nodes/${node.id}`));
			expect(running).toMatchObject({ ipv4: null, status: "running" });
		}
	);

	itMongo(
		"NODE_API_MAX_LIVE caps live nodes per service (stopped ones count)",
		async () => {
			const api = testNodeApi({
				maxLive: { byService: new Map([["ryu", 2]]), fallback: 20 },
				maxPerAccount: 5,
			});
			const { call, nodes, request, view } = azureWorld({ api });
			const one = await view(await request("a1", "idem-svc-0001"));
			await request("a2", "idem-svc-0002");
			await nodes.settle();
			await call("POST", `/nodes/${one.id}/stop`);
			await nodes.settle();
			const third = await request("a3", "idem-svc-0003");
			expect(third.status).toBe(409);
			expect(await third.json()).toMatchObject({
				error: { code: "service_cap_reached" },
			});
			await call("DELETE", `/nodes/${one.id}`);
			await nodes.settle();
			expect((await request("a3", "idem-svc-0004")).status).toBe(201);
			await nodes.settle();
		}
	);
});
