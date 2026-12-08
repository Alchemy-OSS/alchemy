import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { Node } from "@alchemy/db/models/node.model";
import { NODE_IDEMPOTENCY_HEADER, type NodeView } from "@alchemy/shared/nodes";

import type { AzureConfig } from "../src/config-azure";
import type { NodeApiConfig } from "../src/config-nodes";
import { hashToken } from "../src/lib/tokens";
import { AzureVms } from "../src/nodes/azure-vm";
import {
	authenticateNodeAgent,
	recordNodeAgentConnect,
} from "../src/nodes/node-agent";
import type { NodeService } from "../src/nodes/node-service";
import { createNodeService } from "../src/nodes/node-wiring";
import { INTERNAL_NODES_PATH } from "../src/routes/internal-nodes";
import { createTestApp } from "./helpers/app";
import { FakeArm, testAzureConfig } from "./helpers/fake-arm";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * The internal node API Ryu calls (`/internal/nodes/v1`), end to end with
 * Azure faked at the HTTP boundary: auth, the idempotent request, the
 * per-account cap, the pause switch, provisioning and release (nothing
 * left billing, also after a failed create), the boot content, and the
 * node agent's tunnel auth.
 */

const itMongo = registerMongoSuite({ models: [Node] });

const RYU_KEY = "ryu-test-key-0123456789abcdef";
const OTHER_KEY = "other-test-key-0123456789abcdef";
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const API: NodeApiConfig = {
	keys: new Map([
		["ryu", sha(RYU_KEY)],
		["other", sha(OTHER_KEY)],
	]),
	maxPerAccount: 2,
};

const world = (options: { azure?: AzureConfig; paused?: boolean } = {}) => {
	const azure = options.azure ?? testAzureConfig();
	const arm = new FakeArm(azure);
	const nodes = createNodeService(
		{
			azure,
			nodeApi: API,
			publicApiUrl: "https://api.example.com",
			sshKeys: null,
			startsPaused: options.paused ?? false,
		},
		{ azureVms: new AzureVms(arm.client(), azure) }
	) as NodeService;
	const t = createTestApp({
		config: { azure, nodeApi: API, startsPaused: options.paused ?? false },
		nodes,
	});
	const call = (
		method: string,
		path: string,
		init: { body?: unknown; key?: string | null; idem?: string } = {}
	) => {
		const headers: Record<string, string> = {
			"content-type": "application/json",
		};
		const key = init.key === undefined ? RYU_KEY : init.key;
		if (key) {
			headers.authorization = `Bearer ${key}`;
		}
		if (init.idem) {
			headers[NODE_IDEMPOTENCY_HEADER] = init.idem;
		}
		return t.app.request(`${INTERNAL_NODES_PATH}${path}`, {
			body: init.body === undefined ? undefined : JSON.stringify(init.body),
			headers,
			method,
		});
	};
	const request = (accountId: string, idem: string, extra = {}) =>
		call("POST", "/nodes", {
			body: {
				accountId,
				kind: "ryu_node",
				ports: [{ port: 8443, protocol: "tcp" }],
				...extra,
			},
			idem,
		});
	const view = async (response: Response) =>
		((await response.json()) as { node: NodeView }).node;
	return { arm, call, nodes, request, view };
};

const AGENT_TOKEN_LINE = /^AGENT_TOKEN=(.+)$/m;

const decoded = (value: unknown) =>
	Buffer.from(String(value), "base64").toString("utf8");

describe("internal node API: auth", () => {
	test("not mounted without NODE_API_KEYS and Azure", async () => {
		const t = createTestApp();
		const response = await t.app.request(`${INTERNAL_NODES_PATH}/nodes`, {
			headers: { authorization: `Bearer ${RYU_KEY}` },
		});
		expect(response.status).toBe(404);
	});

	itMongo(
		"no key, a wrong key or a key's hash is refused with 401",
		async () => {
			const { arm, call } = world();
			for (const key of [null, "wrong-key-0123456789", sha(RYU_KEY)]) {
				const response = await call("GET", "/nodes?accountId=a1", { key });
				expect(response.status).toBe(401);
				const text = await response.text();
				expect(text).toContain("unauthorized");
				expect(text).not.toContain(RYU_KEY);
			}
			expect(arm.calls).toEqual([]);
		}
	);

	itMongo("a service only sees its own nodes", async () => {
		const { call, nodes, request, view } = world();
		const node = await view(await request("a1", "idem-own-0001"));
		await nodes.settle();
		const other = await call("GET", `/nodes/${node.id}`, { key: OTHER_KEY });
		expect(other.status).toBe(404);
		const list = await call("GET", "/nodes?accountId=a1", { key: OTHER_KEY });
		expect(((await list.json()) as { nodes: unknown[] }).nodes).toEqual([]);
		expect(
			(await call("DELETE", `/nodes/${node.id}`, { key: OTHER_KEY })).status
		).toBe(404);
	});
});

describe("internal node API: request and release", () => {
	itMongo(
		"request creates the VM in the background, then it runs",
		async () => {
			const { arm, call, nodes, request, view } = world();
			const response = await request("a1", "idem-create-0001");
			expect(response.status).toBe(201);
			const created = await view(response);
			expect(created).toMatchObject({
				accountId: "a1",
				agentConnectedAt: null,
				kind: "ryu_node",
				ports: [{ port: 8443, protocol: "tcp" }],
				provider: "azure",
				region: "southeastasia",
				size: "Standard_B2ats_v2",
				status: "requested",
			});
			await nodes.settle();
			const node = await view(await call("GET", `/nodes/${created.id}`));
			expect(node).toMatchObject({ ipv4: "20.40.60.80", status: "running" });
			expect(node.readyAt).not.toBeNull();
			expect(arm.resources.size).toBe(5);
			// The port is open to the gateway only.
			const rules = arm.resource("-nsg")?.properties?.securityRules as {
				properties: Record<string, unknown>;
			}[];
			expect(rules[0]?.properties).toMatchObject({
				destinationPortRange: "8443",
				direction: "Inbound",
				sourceAddressPrefix: "10.20.0.0/24",
			});
		}
	);

	itMongo(
		"the boot: agent install in customData, the token only in userData, no secret anywhere",
		async () => {
			const azure = testAzureConfig();
			const { arm, nodes, request, view } = world({ azure });
			const node = await view(await request("a1", "idem-boot-0001"));
			await nodes.settle();
			const vm = arm.resource("-vm")?.properties as {
				osProfile: { customData: string };
				userData: string;
			};
			const customData = decoded(vm.osProfile.customData);
			const userData = decoded(vm.userData);
			expect(customData).toContain(azure.agentBundleUrl);
			expect(customData).toContain(azure.agentBundleSha256);
			expect(customData).toContain("systemctl enable --now alchemy-agent");
			const token = AGENT_TOKEN_LINE.exec(userData)?.[1] ?? "";
			expect(token.length).toBeGreaterThan(20);
			expect(userData).toContain(`AGENT_SERVER_ID=${node.id}\n`);
			const stored = await Node.findById(node.id).lean();
			expect(stored?.agentTokenHash).toBe(hashToken(token));
			expect(customData).not.toContain(token);
			const everything = JSON.stringify([...arm.resources.values()]);
			for (const text of [customData, userData, everything]) {
				expect(text).not.toContain(azure.clientSecret);
			}
		}
	);

	itMongo(
		"the same key and body is answered with the same node; another body is a conflict",
		async () => {
			const { arm, nodes, request, view } = world();
			const first = await view(await request("a1", "idem-replay-0001"));
			await nodes.settle();
			const putsBefore = arm.calls.filter((c) => c.method === "PUT").length;
			const again = await request("a1", "idem-replay-0001");
			expect(again.status).toBe(200);
			expect((await view(again)).id).toBe(first.id);
			const changed = await request("a1", "idem-replay-0001", {
				ports: [{ port: 9000, protocol: "udp" }],
			});
			expect(changed.status).toBe(409);
			expect(await changed.json()).toMatchObject({
				error: { code: "idempotency_conflict" },
			});
			expect(arm.calls.filter((c) => c.method === "PUT")).toHaveLength(
				putsBefore
			);
			expect(await Node.countDocuments()).toBe(1);
		}
	);

	itMongo("a missing or malformed idempotency key is a 400", async () => {
		const { call } = world();
		const body = { accountId: "a1", kind: "ryu_node" };
		expect((await call("POST", "/nodes", { body })).status).toBe(400);
		expect(
			(await call("POST", "/nodes", { body, idem: "bad key!" })).status
		).toBe(400);
	});

	itMongo(
		"the per-account cap: a third live node is refused until one is released",
		async () => {
			const { call, nodes, request, view } = world();
			const one = await view(await request("a1", "idem-cap-0001"));
			await request("a1", "idem-cap-0002");
			const third = await request("a1", "idem-cap-0003");
			expect(third.status).toBe(409);
			expect(await third.json()).toMatchObject({
				error: { code: "node_cap_reached" },
			});
			expect((await request("a2", "idem-cap-0004")).status).toBe(201);
			await nodes.settle();
			expect((await call("DELETE", `/nodes/${one.id}`)).status).toBe(202);
			await nodes.settle();
			expect((await request("a1", "idem-cap-0005")).status).toBe(201);
			await nodes.settle();
		}
	);

	itMongo(
		"a size outside AZURE_VM_SIZES and a per-port source are refused",
		async () => {
			const { request } = world();
			const size = await request("a1", "idem-size-0001", {
				size: "Standard_D64s_v5",
			});
			expect(size.status).toBe(422);
			expect(await size.json()).toMatchObject({
				error: { code: "node_not_allowed" },
			});
			const sources = await request("a1", "idem-src-0001", {
				ports: [{ port: 22, protocol: "tcp", sources: ["0.0.0.0/0"] }],
			});
			expect(sources.status).toBe(400);
			expect(await Node.countDocuments()).toBe(0);
		}
	);

	itMongo(
		"release deletes every resource; releasing again is a no-op",
		async () => {
			const { arm, call, nodes, request, view } = world();
			const node = await view(await request("a1", "idem-release-0001"));
			await nodes.settle();
			const released = await call("DELETE", `/nodes/${node.id}`);
			expect(released.status).toBe(202);
			expect((await view(released)).status).toBe("releasing");
			await nodes.settle();
			const after = await view(await call("GET", `/nodes/${node.id}`));
			expect(after).toMatchObject({ ipv4: null, status: "released" });
			expect(after.releasedAt).not.toBeNull();
			expect(arm.resources.size).toBe(0);
			const again = await call("DELETE", `/nodes/${node.id}`);
			expect((await view(again)).status).toBe("released");
			await nodes.settle();
			expect(arm.resources.size).toBe(0);
		}
	);

	itMongo(
		"a failed create is marked failed and its release removes what was made",
		async () => {
			const { arm, call, nodes, request, view } = world();
			arm.failWith = (r) =>
				r.method === "PUT" && r.path.endsWith("-vm")
					? new Error("SkuNotAvailable")
					: null;
			const node = await view(await request("a1", "idem-fail-0001"));
			await nodes.settle();
			const failed = await view(await call("GET", `/nodes/${node.id}`));
			expect(failed.status).toBe("failed");
			expect(failed.error).toContain("SkuNotAvailable");
			expect(arm.resources.size).toBe(3);
			arm.failWith = null;
			await call("DELETE", `/nodes/${node.id}`);
			await nodes.settle();
			expect(arm.resources.size).toBe(0);
			expect((await Node.findById(node.id).lean())?.status).toBe("released");
		}
	);

	itMongo(
		"a node released while it is being created is deleted when the create ends",
		async () => {
			const { arm, call, nodes, request, view } = world();
			let release: Promise<Response> | null = null;
			let nodeId = "";
			arm.failWith = (r) => {
				if (r.method === "PUT" && r.path.endsWith("-vm") && !release) {
					release = Promise.resolve(call("DELETE", `/nodes/${nodeId}`));
				}
				return null;
			};
			nodeId = (await view(await request("a1", "idem-race-0001"))).id;
			await nodes.settle();
			expect(release).not.toBeNull();
			await release;
			await nodes.settle();
			expect(arm.resources.size).toBe(0);
			expect((await Node.findById(nodeId).lean())?.status).toBe("released");
		}
	);
});

describe("internal node API: starts paused", () => {
	itMongo("no node is requested and no VM created while paused", async () => {
		const { arm, request } = world({ paused: true });
		const response = await request("a1", "idem-paused-0001");
		expect(response.status).toBe(503);
		expect(await response.json()).toMatchObject({
			error: { code: "starts_paused" },
		});
		expect(await Node.countDocuments()).toBe(0);
		expect(arm.calls).toEqual([]);
	});

	itMongo(
		"a node left requested is not created at boot while paused, and is once resumed unpaused",
		async () => {
			const live = world();
			const created = await live.request("a1", "idem-resume-0001");
			const { id } = await live.view(created);
			await live.nodes.settle();
			await Node.updateOne({ _id: id }, { $set: { status: "requested" } });
			await live.nodes.settle();
			const paused = world({ paused: true });
			expect(await paused.nodes.resume()).toBe(1);
			await paused.nodes.settle();
			expect((await Node.findById(id).lean())?.status).toBe("requested");
			expect(paused.arm.calls).toEqual([]);
			const resumed = world();
			await resumed.nodes.resume();
			await resumed.nodes.settle();
			expect((await Node.findById(id).lean())?.status).toBe("running");
		}
	);

	itMongo("release still works while paused", async () => {
		const live = world();
		const { id } = await live.view(await live.request("a1", "idem-prel-0001"));
		await live.nodes.settle();
		const paused = world({ paused: true });
		expect((await paused.call("DELETE", `/nodes/${id}`)).status).toBe(202);
		await paused.nodes.settle();
		expect((await Node.findById(id).lean())?.status).toBe("released");
		expect(paused.arm.resources.size).toBe(0);
	});
});

describe("node agent tunnel auth", () => {
	itMongo(
		"the node's token authenticates its agent until the node is released",
		async () => {
			const { arm, call, nodes, request, view } = world();
			const node = await view(await request("a1", "idem-agent-0001"));
			await nodes.settle();
			const userData = decoded(arm.resource("-vm")?.properties?.userData);
			const token = AGENT_TOKEN_LINE.exec(userData)?.[1] ?? "";
			const headers = (bearer: string, id = node.id) =>
				new Headers({ authorization: `Bearer ${bearer}`, "x-server-id": id });
			expect(await authenticateNodeAgent(headers(token))).toEqual({
				nodeId: node.id,
			});
			expect(await authenticateNodeAgent(headers(`${token}x`))).toBeNull();
			expect(
				await authenticateNodeAgent(headers(token, "65f0000000000000000000ff"))
			).toBeNull();
			await recordNodeAgentConnect(node.id);
			const connected = await view(await call("GET", `/nodes/${node.id}`));
			expect(connected.agentConnectedAt).not.toBeNull();
			await call("DELETE", `/nodes/${node.id}`);
			await nodes.settle();
			expect(await authenticateNodeAgent(headers(token))).toBeNull();
		}
	);
});
