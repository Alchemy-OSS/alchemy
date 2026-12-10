import { describe, expect } from "bun:test";
import { Node } from "@alchemy/db/models/node.model";
import type {
	NodeAgentStatus,
	NodeAgentWorkload,
	NodeStatus,
} from "@alchemy/shared/nodes";
import { AGENT_CONNECT_PATH } from "@alchemy/shared/protocol";
import { websocket } from "hono/bun";

import { DEFAULT_LIMIT_MAX } from "../src/config-nodes";
import { hashToken } from "../src/lib/tokens";
import { LAST_SEEN_WRITE_MS, NodeAgentHub } from "../src/nodes/node-agent-hub";
import { WorkloadSealer } from "../src/nodes/node-workload";
import { TunnelHub } from "../src/tunnel/hub";
import { createTunnelRoutes } from "../src/tunnel/route";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	SECRET_VALUE,
	TEST_SECRETS,
	TUNNEL_SECRET,
	testWorkload,
} from "./helpers/node-world";
import { waitFor } from "./helpers/wait";

/**
 * A Ryu node's agent on the real agent tunnel (Bun.serve, a real
 * WebSocket) and the node agent hub behind it: the token connects while
 * the node's VM is up and only when the node API is on; the connect and
 * every heartbeat are recorded (`agentConnectedAt`, `agentLastSeenAt`);
 * the agent gets its workload with the env opened on every connect and
 * hello; its reports move the workload's state, usage and caps, fail the
 * node on a pull failure (secrets scrubbed) and bring a fixed one back.
 */

const itMongo = registerMongoSuite({ models: [Node] });

const TOKEN = "n".repeat(43);
const sealer = new WorkloadSealer(TEST_SECRETS);

const nodeDoc = (nodeStatus: NodeStatus, withWorkload = true) =>
	Node.create({
		accountId: "a1",
		agentTokenHash: hashToken(TOKEN),
		idempotencyKey: `idem-tunnel-${nodeStatus}-${withWorkload}`,
		kind: "ryu_node",
		limits: withWorkload ? DEFAULT_LIMIT_MAX : null,
		ports: [],
		provider: "azure",
		readyAt: new Date(),
		region: "southeastasia",
		requestHash: "h",
		runningSince: new Date(),
		service: "ryu",
		size: "Standard_B2ats_v2",
		status: nodeStatus,
		workload: withWorkload ? sealer.stored(testWorkload()) : null,
	});

const serve = (withNodes: boolean) => {
	let now = Date.now();
	const nodeAgents = new NodeAgentHub({
		https: null,
		now: () => new Date(now),
		sealer,
	});
	const hub = new TunnelHub({
		onDisconnect: () => undefined,
		onEvent: () => undefined,
		onHello: () => Promise.resolve(null),
	});
	const http = Bun.serve({
		fetch: createTunnelRoutes(hub, {
			nodeAgents: withNodes ? nodeAgents : null,
		}).fetch,
		hostname: "127.0.0.1",
		port: 0,
		websocket,
	});
	const upgrade = (bearer: string, id: string) =>
		fetch(`http://127.0.0.1:${http.port}${AGENT_CONNECT_PATH}`, {
			headers: {
				Authorization: `Bearer ${bearer}`,
				Connection: "Upgrade",
				Upgrade: "websocket",
				"X-Server-Id": id,
			},
		});
	const connect = (id: string) => {
		const ws = new WebSocket(
			`ws://127.0.0.1:${http.port}${AGENT_CONNECT_PATH}`,
			{
				headers: { Authorization: `Bearer ${TOKEN}`, "X-Server-Id": id },
			} as unknown as string[]
		);
		const frames: { type?: string; workload?: NodeAgentWorkload | null }[] = [];
		ws.addEventListener("message", (event) =>
			frames.push(JSON.parse(String(event.data)))
		);
		return { frames, ws };
	};
	const advance = (ms: number) => {
		now += ms;
	};
	return { advance, connect, http, nodeAgents, upgrade };
};

const status = (overrides: Partial<NodeAgentStatus> = {}): NodeAgentStatus => ({
	failure: null,
	generation: 0,
	healthyAt: null,
	httpsReadyAt: null,
	limitHit: null,
	restarts: 0,
	state: "running",
	type: "node.status",
	usage: { cpuSecondsLast24h: 12.5, egressBytesThisMonth: 4096 },
	...overrides,
});

const stored = async (id: string) => await Node.findById(id).lean();
const sentWorkloads = (frames: { type?: string }[]) =>
	frames.filter((frame) => frame.type === "node.workload").length;

describe("node agents on the agent tunnel (mongo)", () => {
	itMongo(
		"a running node's agent connects, is recorded, pinged and sent its workload",
		async () => {
			const node = await nodeDoc("running");
			const id = node._id.toString();
			const { connect, http } = serve(true);
			const { frames, ws } = connect(id);
			try {
				await waitFor(() => sentWorkloads(frames) > 0, {
					message: "workload frame",
				});
				expect(frames[0]?.type).toBe("ping");
				const sent = frames.find((f) => f.type === "node.workload")?.workload;
				expect(sent).toMatchObject({
					dataPath: "/var/lib/ryu",
					env: { RYU_BOOTSTRAP_KEY: SECRET_VALUE },
					generation: 0,
					limits: DEFAULT_LIMIT_MAX,
					port: 7980,
					publish: [],
				});
				expect(sent?.sidecars[0]).toMatchObject({
					args: ["tunnel", "--no-autoupdate", "run"],
					env: { TUNNEL_TOKEN: TUNNEL_SECRET },
					name: "tunnel",
				});
				const after = await waitFor(
					async () => (await stored(id))?.agentConnectedAt,
					{ message: "agentConnectedAt" }
				);
				expect(after).toBeInstanceOf(Date);
				expect((await stored(id))?.agentLastSeenAt).toBeInstanceOf(Date);
				// A hello sends the workload again; a game hello or junk changes nothing.
				ws.send(JSON.stringify({ agentVersion: "1.0.0", type: "node.hello" }));
				await waitFor(() => sentWorkloads(frames) === 2);
				ws.send(JSON.stringify({ serverId: id, type: "hello" }));
				ws.send("not json");
				expect(ws.readyState).toBe(WebSocket.OPEN);
			} finally {
				ws.close();
				await http.stop(true);
			}
		}
	);

	itMongo(
		"reports move the workload state, usage and caps; heartbeats are throttled",
		async () => {
			const node = await nodeDoc("running");
			const id = node._id.toString();
			const { advance, connect, http } = serve(true);
			const { frames, ws } = connect(id);
			try {
				await waitFor(() => sentWorkloads(frames) > 0);
				await waitFor(async () => (await stored(id))?.agentConnectedAt);
				const seenAt = (await stored(id))?.agentLastSeenAt?.getTime();
				ws.send(JSON.stringify({ ts: 1, type: "pong" }));
				advance(LAST_SEEN_WRITE_MS + 1);
				ws.send(JSON.stringify({ ts: 2, type: "pong" }));
				await waitFor(
					async () =>
						(await stored(id))?.agentLastSeenAt?.getTime() ===
						(seenAt ?? 0) + LAST_SEEN_WRITE_MS + 1,
					{ message: "heartbeat written once" }
				);
				const healthyAt = Date.UTC(2026, 11, 8, 9);
				ws.send(
					JSON.stringify(status({ healthyAt, limitHit: "egress", restarts: 2 }))
				);
				const after = await waitFor(async () => {
					const doc = await stored(id);
					return doc?.workload?.healthyAt ? doc : null;
				});
				expect(after?.workload).toMatchObject({
					restarts: 2,
					state: "running",
				});
				expect(after?.workload?.healthyAt?.getTime()).toBe(healthyAt);
				expect(after?.usage).toEqual({
					cpuSecondsLast24h: 12.5,
					egressBytesThisMonth: 4096,
				});
				expect(after?.limitHit).toBe("egress");
			} finally {
				ws.close();
				await http.stop(true);
			}
		}
	);

	itMongo(
		"a pull failure fails the node with its secrets scrubbed; a healthy report brings it back",
		async () => {
			const node = await nodeDoc("running");
			const id = node._id.toString();
			const { connect, http } = serve(true);
			const { frames, ws } = connect(id);
			try {
				await waitFor(() => sentWorkloads(frames) > 0);
				ws.send(
					JSON.stringify(
						status({
							failure: {
								code: "image_pull_failed",
								message: `denied for ${SECRET_VALUE}`,
							},
							state: "exited",
						})
					)
				);
				const failed = await waitFor(async () => {
					const doc = await stored(id);
					return doc?.status === "failed" ? doc : null;
				});
				expect(failed?.errorCode).toBe("image_pull_failed");
				expect(failed?.error).toContain("[redacted]");
				expect(failed?.error).not.toContain(SECRET_VALUE);
				ws.send(JSON.stringify(status({ healthyAt: Date.now() })));
				const back = await waitFor(async () => {
					const doc = await stored(id);
					return doc?.status === "running" ? doc : null;
				});
				expect(back).toMatchObject({ error: null, errorCode: null });
			} finally {
				ws.close();
				await http.stop(true);
			}
		}
	);

	itMongo(
		"an agent on an older generation gets the workload again",
		async () => {
			const node = await nodeDoc("running");
			const id = node._id.toString();
			await Node.updateOne({ _id: id }, { $set: { "workload.generation": 3 } });
			const { connect, http } = serve(true);
			const { frames, ws } = connect(id);
			try {
				await waitFor(() => sentWorkloads(frames) > 0);
				ws.send(JSON.stringify(status({ generation: 2, healthyAt: 1 })));
				await waitFor(() => sentWorkloads(frames) === 2, {
					message: "workload sent again",
				});
				// The old generation's health is not the new one's.
				expect((await stored(id))?.workload?.healthyAt).toBe(null);
			} finally {
				ws.close();
				await http.stop(true);
			}
		}
	);

	itMongo(
		"a wrong token, another id, a stopped or a released node is refused before the upgrade",
		async () => {
			const running = await nodeDoc("running", false);
			const stopped = await nodeDoc("stopped");
			const released = await nodeDoc("released");
			const { http, upgrade } = serve(true);
			try {
				const cases: [string, string][] = [
					[`${TOKEN}x`, running._id.toString()],
					[TOKEN, "65f0000000000000000000ff"],
					[TOKEN, stopped._id.toString()],
					[TOKEN, released._id.toString()],
				];
				for (const [bearer, id] of cases) {
					expect((await upgrade(bearer, id)).status).toBe(401);
				}
				expect((await stored(running._id.toString()))?.agentConnectedAt).toBe(
					null
				);
			} finally {
				await http.stop(true);
			}
		}
	);

	itMongo("without the node API the tunnel refuses node agents", async () => {
		const node = await nodeDoc("running");
		const { http, upgrade } = serve(false);
		try {
			expect((await upgrade(TOKEN, node._id.toString())).status).toBe(401);
		} finally {
			await http.stop(true);
		}
	});

	itMongo("disconnect closes the node's tunnel", async () => {
		const node = await nodeDoc("running", false);
		const id = node._id.toString();
		const { connect, http, nodeAgents } = serve(true);
		const { frames, ws } = connect(id);
		try {
			await waitFor(() => frames.length > 0);
			await waitFor(() => nodeAgents.connected(id));
			const closed = new Promise<number>((resolve) =>
				ws.addEventListener("close", (event) => resolve(event.code))
			);
			nodeAgents.disconnect(id);
			expect(await closed).toBe(4002);
			expect(nodeAgents.connected(id)).toBe(false);
		} finally {
			await http.stop(true);
		}
	});
});
