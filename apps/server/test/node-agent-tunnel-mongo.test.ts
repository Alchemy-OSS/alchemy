import { describe, expect } from "bun:test";
import { Node } from "@alchemy/db/models/node.model";
import type { NodeStatus } from "@alchemy/shared/nodes";
import { AGENT_CONNECT_PATH } from "@alchemy/shared/protocol";
import { websocket } from "hono/bun";

import { hashToken } from "../src/lib/tokens";
import { TunnelHub } from "../src/tunnel/hub";
import { createTunnelRoutes } from "../src/tunnel/route";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { waitFor } from "./helpers/wait";

/**
 * A Ryu node's agent on the real agent tunnel (Bun.serve, a real
 * WebSocket): its token connects while the node is provisioning or
 * running and only when the node API is on; the connect is recorded in
 * `agentConnectedAt`; the control plane pings it; a wrong token, another node's id or a released node is a 401 before the
 * upgrade.
 */

const itMongo = registerMongoSuite({ models: [Node] });

const TOKEN = "n".repeat(43);

const nodeDoc = (status: NodeStatus) =>
	Node.create({
		accountId: "a1",
		agentTokenHash: hashToken(TOKEN),
		idempotencyKey: `idem-tunnel-${status}`,
		kind: "ryu_node",
		ports: [],
		provider: "azure",
		region: "southeastasia",
		requestHash: "h",
		service: "ryu",
		size: "Standard_B2ats_v2",
		status,
	});

const serve = (nodeAgents: boolean) => {
	const hub = new TunnelHub({
		onDisconnect: () => undefined,
		onEvent: () => undefined,
		onHello: () => Promise.resolve(null),
	});
	const http = Bun.serve({
		fetch: createTunnelRoutes(hub, { nodeAgents }).fetch,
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
	const connect = (id: string) =>
		new WebSocket(`ws://127.0.0.1:${http.port}${AGENT_CONNECT_PATH}`, {
			headers: { Authorization: `Bearer ${TOKEN}`, "X-Server-Id": id },
		} as unknown as string[]);
	return { connect, http, upgrade };
};

describe("node agents on the agent tunnel (mongo)", () => {
	itMongo(
		"a running node's agent connects, is recorded and pinged",
		async () => {
			const node = await nodeDoc("running");
			const id = node._id.toString();
			const { connect, http } = serve(true);
			const ws = connect(id);
			try {
				const frames: { type?: string }[] = [];
				ws.addEventListener("message", (event) =>
					frames.push(JSON.parse(String(event.data)))
				);
				await waitFor(() => frames.length > 0, { message: "first frame" });
				expect(frames[0]?.type).toBe("ping");
				const stored = await waitFor(
					async () => (await Node.findById(id).lean())?.agentConnectedAt,
					{ message: "agentConnectedAt" }
				);
				expect(stored).toBeInstanceOf(Date);
				// A hello does not make it a game server agent: no welcome.
				ws.send(JSON.stringify({ serverId: id, type: "hello" }));
				ws.send("not json");
				expect(ws.readyState).toBe(WebSocket.OPEN);
				expect(frames.every((frame) => frame.type === "ping")).toBe(true);
			} finally {
				ws.close();
				await http.stop(true);
			}
		}
	);

	itMongo(
		"a wrong token, another id or a released node is refused before the upgrade",
		async () => {
			const running = await nodeDoc("running");
			const released = await nodeDoc("released");
			const { http, upgrade } = serve(true);
			try {
				const cases: [string, string][] = [
					[`${TOKEN}x`, running._id.toString()],
					[TOKEN, "65f0000000000000000000ff"],
					[TOKEN, released._id.toString()],
				];
				for (const [bearer, id] of cases) {
					expect((await upgrade(bearer, id)).status).toBe(401);
				}
				expect(
					(await Node.findById(running._id).lean())?.agentConnectedAt
				).toBe(null);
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
});
