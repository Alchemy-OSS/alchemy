import { describe, expect, test } from "bun:test";
import { Node } from "@alchemy/db/models/node.model";
import { NODE_IDEMPOTENCY_HEADER, type NodeView } from "@alchemy/shared/nodes";
import type { Hono } from "hono";
import { websocket } from "hono/bun";

import { parseAzureConfig } from "../src/config-azure";
import { parseNodeHttpsConfig } from "../src/config-node-https";
import {
	FAKE_GROUP_TAGS_PATH,
	FAKE_VMS_PATH,
	startFakeAzure,
} from "../src/dev/fake-azure";
import type { FakeVmView } from "../src/dev/fake-node-agents";
import { azureVmsFor } from "../src/nodes/azure-services";
import { createNodeService } from "../src/nodes/node-wiring";
import { INTERNAL_NODES_PATH } from "../src/routes/internal-nodes";
import { createTestApp } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	RYU_KEY,
	SECRET_VALUE,
	TEST_SECRETS,
	TUNNEL_SECRET,
	testNodeApi,
	testWorkload,
} from "./helpers/node-world";
import { waitFor } from "./helpers/wait";

/**
 * N-9: `bun run dev:fake-azure` against the real API over real HTTP. The
 * API reads the printed env (`AZURE_DEV_ARM_URL` and fake `AZURE_*`) with
 * the production config parser and the production ARM wiring; a node
 * request makes a fake VM whose agent dials the API's agent tunnel, gets
 * its workload and reports it healthy, so the node runs. The fake answers
 * the workload each VM was given; stop hangs the agent up, start dials
 * with the fresh token, release deletes the VM. The fake's group tags
 * close and open the cost guard, and with the two optional `NODE_HTTPS_*`
 * lines a node gets its HTTPS name.
 */

const itMongo = registerMongoSuite({ models: [Node] });

function devWorld(env: Record<string, string> = {}) {
	const fake = startFakeAzure(0);
	let app: Hono | null = null;
	const api = Bun.serve({
		fetch: (request, server) =>
			app ? app.fetch(request, server) : new Response("boot", { status: 503 }),
		hostname: "127.0.0.1",
		port: 0,
		websocket,
	});
	const publicApiUrl = `http://127.0.0.1:${api.port}`;
	const azure = parseAzureConfig({ ...fake.env, NODE_ENV: "development" });
	if (!azure) {
		throw new Error("the printed env did not configure Azure");
	}
	const nodeApi = testNodeApi();
	const nodes = createNodeService(
		{
			azure,
			hetznerNodes: null,
			nodeApi,
			nodeHttps: parseNodeHttpsConfig(env),
			platformSecrets: TEST_SECRETS,
			publicApiUrl,
			sshKeys: null,
			startsPaused: false,
		},
		{ azureVms: azureVmsFor(azure), hetznerNodes: null }
	);
	if (!nodes) {
		throw new Error("no node service");
	}
	app = createTestApp({
		config: { azure, nodeApi, publicApiUrl, startsPaused: false },
		nodes,
	}).app as unknown as Hono;
	const call = async (
		method: string,
		path: string,
		body?: unknown,
		idem = "idem-fake-azure-0001"
	) => {
		const response = await fetch(
			`${publicApiUrl}${INTERNAL_NODES_PATH}${path}`,
			{
				body: body === undefined ? undefined : JSON.stringify(body),
				headers: {
					authorization: `Bearer ${RYU_KEY}`,
					"content-type": "application/json",
					[NODE_IDEMPOTENCY_HEADER]: idem,
				},
				method,
			}
		);
		const answer = (await response.json()) as {
			error?: { code: string };
			node: NodeView;
		};
		return {
			code: answer.error?.code ?? null,
			node: answer.node,
			status: response.status,
		};
	};
	const vms = async () =>
		(
			(await (await fetch(`${fake.url}${FAKE_VMS_PATH}`)).json()) as {
				vms: FakeVmView[];
			}
		).vms;
	const stop = async () => {
		await nodes.settle();
		await fake.stop();
		await api.stop(true);
	};
	return { call, fake, nodes, stop, vms };
}

describe("dev:fake-azure (N-9)", () => {
	itMongo(
		"a node runs end to end against the fake, and its workload can be read",
		async () => {
			const world = devWorld();
			const { call, fake, nodes, vms } = world;
			try {
				expect(fake.env.AZURE_DEV_ARM_URL).toBe(fake.url);
				const created = await call("POST", "/nodes", {
					accountId: "acct-dev",
					kind: "ryu_node",
					ports: [],
					tags: { "ryu-basis": "trial" },
					workload: testWorkload(),
				});
				expect(created.status).toBe(201);
				await nodes.settle();
				const { id } = created.node;
				const running = await waitFor(
					async () => {
						const { node } = await call("GET", `/nodes/${id}`);
						return node.workload?.state === "running" && node.agentConnectedAt
							? node
							: null;
					},
					{ message: "running node with a connected agent", timeoutMs: 10_000 }
				);
				expect(running).toMatchObject({ errorCode: null, status: "running" });
				expect(running.workload?.healthyAt).not.toBeNull();
				const [vm] = await vms();
				expect(vm).toMatchObject({
					agent: "connected",
					nodeId: id,
					powerState: "running",
				});
				expect(vm?.tags["ryu-basis"]).toBe("trial");
				expect(vm?.workload).toMatchObject({
					dataPath: "/var/lib/ryu",
					env: { RYU_BOOTSTRAP_KEY: SECRET_VALUE },
					port: 7980,
					publish: [],
				});
				expect(vm?.workload?.sidecars[0]?.env).toEqual({
					TUNNEL_TOKEN: TUNNEL_SECRET,
				});

				// Stop: the VM is deallocated and its agent hangs up.
				expect((await call("POST", `/nodes/${id}/stop`)).status).toBe(202);
				await nodes.settle();
				const [stopped] = await vms();
				expect(stopped).toMatchObject({
					agent: "off",
					powerState: "deallocated",
				});
				// Start: the agent dials with the fresh token and is let in.
				expect((await call("POST", `/nodes/${id}/start`)).status).toBe(202);
				await nodes.settle();
				await waitFor(async () => (await vms())[0]?.agent === "connected", {
					message: "agent connected again",
					timeoutMs: 10_000,
				});
				const restarted = await call("GET", `/nodes/${id}`);
				expect(restarted.node.status).toBe("running");

				// Release deletes the VM.
				expect((await call("DELETE", `/nodes/${id}`)).status).toBe(202);
				await nodes.settle();
				expect(await vms()).toEqual([]);
				expect((await call("GET", `/nodes/${id}`)).node.status).toBe(
					"released"
				);
			} finally {
				await world.stop();
			}
		}
	);

	itMongo("the fake's group tags close and open the cost guard", async () => {
		const world = devWorld();
		const { call, fake, nodes } = world;
		const tags = (body?: unknown) =>
			fetch(`${fake.url}${FAKE_GROUP_TAGS_PATH}`, {
				body: body === undefined ? undefined : JSON.stringify(body),
				method: body === undefined ? "GET" : "PUT",
			});
		const request = { accountId: "acct-dev", kind: "ryu_node", ports: [] };
		try {
			expect(await (await tags()).json()).toEqual({ tags: {} });
			expect((await tags(["not", "tags"])).status).toBe(400);
			expect((await tags({ "ryu-guard-state": "stopped" })).status).toBe(200);
			const refused = await call("POST", "/nodes", request);
			expect(refused).toMatchObject({ code: "guard_stopped", status: 503 });
			expect(await world.vms()).toEqual([]);
			expect(await (await tags({})).json()).toEqual({ tags: {} });
			const created = await call("POST", "/nodes", request);
			expect(created.status).toBe(201);
			await nodes.settle();
			expect(await world.vms()).toHaveLength(1);
			await call("DELETE", `/nodes/${created.node.id}`);
		} finally {
			await world.stop();
		}
	});

	itMongo(
		"with NODE_HTTPS_DOMAIN and NODE_HTTPS_TLS=internal a node that asks (https: true) gets its name and the fake agent says it answers",
		async () => {
			const world = devWorld({
				NODE_HTTPS_DOMAIN: "node.localtest.me",
				NODE_HTTPS_TLS: "internal",
			});
			const { call, nodes, vms } = world;
			try {
				const created = await call("POST", "/nodes", {
					accountId: "acct-dev",
					https: true,
					kind: "ryu_node",
					ports: [],
					workload: testWorkload(),
				});
				expect(created.status).toBe(201);
				const { id } = created.node;
				expect(created.node.publicUrl).toBe(`https://${id}.node.localtest.me`);
				await nodes.settle();
				const named = await waitFor(
					async () => {
						const { node } = await call("GET", `/nodes/${id}`);
						return node.publicUrlReadyAt ? node : null;
					},
					{ message: "a node whose name answers", timeoutMs: 10_000 }
				);
				expect(named.status).toBe("running");
				const [vm] = await vms();
				expect(vm?.workload?.https).toMatchObject({
					certPem: null,
					host: `${id}.node.localtest.me`,
					keyPem: null,
					tls: "internal",
				});
				await call("DELETE", `/nodes/${id}`);
			} finally {
				await world.stop();
			}
		}
	);

	test("the fake refuses a wrong client secret like Entra", async () => {
		const fake = startFakeAzure(0);
		try {
			const tenant = fake.env.AZURE_TENANT_ID;
			const response = await fetch(`${fake.url}/${tenant}/oauth2/v2.0/token`, {
				body: new URLSearchParams({
					client_id: String(fake.env.AZURE_CLIENT_ID),
					client_secret: "wrong",
					grant_type: "client_credentials",
				}),
				method: "POST",
			});
			expect(response.status).toBe(401);
			const arm = await fetch(
				`${fake.url}/subscriptions/x/resourceGroups/y?api-version=1`
			);
			expect(arm.status).toBe(401);
		} finally {
			await fake.stop();
		}
	});
});
