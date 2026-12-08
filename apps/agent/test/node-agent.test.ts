import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
	type ControlToNodeAgent,
	type NodeAgentToControl,
	NodeAgentToControlSchema,
} from "@alchemy/shared/nodes";
import { AGENT_CONNECT_PATH } from "@alchemy/shared/protocol";
import type { Server, ServerWebSocket } from "bun";

import { parseAgentConfig } from "../src/config";
import { type NodeAgent, startNodeAgent } from "../src/node/node-agent";
import { tempDir, waitFor } from "./helpers";
import { FakeHostCommands, testAgentWorkload } from "./node-fakes";

/**
 * A Ryu node's agent (`AGENT_ROLE=node`, N-1, N-5) against a fake
 * control plane on a real WebSocket: it dials the agent tunnel with its
 * node id and token, says hello, answers pings (the heartbeat the control
 * plane records as `agentLastSeenAt`), runs the workload it is sent and
 * reports its state, and dials again after the connection drops.
 */

const TOKEN = "node-agent-token-not-real-0123456789";
const NODE_ID = "65f0000000000000000000aa";

interface Connection {
	authorization: string | null;
	nodeId: string | null;
	path: string;
}

class FakeControlPlane {
	readonly connections: Connection[] = [];
	readonly received: NodeAgentToControl[] = [];
	private socket: ServerWebSocket<Connection> | null = null;
	readonly server: Server<Connection>;

	constructor() {
		this.server = Bun.serve<Connection>({
			fetch: (request, server) => {
				const url = new URL(request.url);
				const data: Connection = {
					authorization: request.headers.get("authorization"),
					nodeId: request.headers.get("x-server-id"),
					path: url.pathname,
				};
				return server.upgrade(request, { data })
					? undefined
					: new Response("upgrade required", { status: 400 });
			},
			port: 0,
			websocket: {
				message: (_ws, message) => {
					this.received.push(
						NodeAgentToControlSchema.parse(JSON.parse(String(message)))
					);
				},
				open: (ws) => {
					this.connections.push(ws.data);
					this.socket = ws;
				},
			},
		});
	}

	get url(): string {
		return `http://127.0.0.1:${this.server.port}`;
	}

	send(message: ControlToNodeAgent): void {
		this.socket?.send(JSON.stringify(message));
	}

	drop(): void {
		this.socket?.close(1012, "restart");
		this.socket = null;
	}

	of<T extends NodeAgentToControl["type"]>(type: T) {
		return this.received.filter(
			(message): message is Extract<NodeAgentToControl, { type: T }> =>
				message.type === type
		);
	}
}

describe("node agent", () => {
	let dir = "";
	let cleanup: () => Promise<void> = async () => undefined;
	let control: FakeControlPlane | null = null;
	let agent: NodeAgent | null = null;

	beforeEach(async () => {
		({ cleanup, dir } = await tempDir());
		control = new FakeControlPlane();
	});
	afterEach(async () => {
		await agent?.shutdown();
		agent = null;
		control?.server.stop(true);
		await cleanup();
	});

	async function start(cp: FakeControlPlane) {
		const host = new FakeHostCommands();
		const config = parseAgentConfig({
			AGENT_CONTROL_PLANE_URL: cp.url,
			AGENT_DATA_DIR: join(dir, "data"),
			AGENT_ROLE: "node",
			AGENT_SERVER_ID: NODE_ID,
			AGENT_STATE_DIR: join(dir, "state"),
			AGENT_TOKEN: TOKEN,
		});
		expect(config.role).toBe("node");
		agent = await startNodeAgent(config, {
			host: {
				cgroupDir: join(dir, "cgroup"),
				cpus: 2,
				envDir: join(dir, "env"),
				run: host.run,
				sliceUnitPath: join(dir, "alchemy_workload.slice"),
			},
			probe: () => Promise.resolve(true),
		});
		return host;
	}

	test("dials with its id and token, says hello, answers pings", async () => {
		const cp = control as FakeControlPlane;
		await start(cp);
		await waitFor(() => cp.of("node.hello").length === 1);
		expect(cp.connections[0]).toEqual({
			authorization: `Bearer ${TOKEN}`,
			nodeId: NODE_ID,
			path: AGENT_CONNECT_PATH,
		});
		cp.send({ ts: 42, type: "ping" });
		await waitFor(() => cp.of("pong").length === 1);
		expect(cp.of("pong")[0]?.ts).toBe(42);
	});

	test("runs the workload it is sent and reports it running", async () => {
		const cp = control as FakeControlPlane;
		const host = await start(cp);
		await waitFor(() => cp.of("node.hello").length === 1);
		cp.send({ type: "node.workload", workload: testAgentWorkload() });
		await waitFor(() =>
			cp.of("node.status").some((status) => status.state === "running")
		);
		expect(host.containers.size).toBe(2);
		const running = cp.of("node.status").find((s) => s.state === "running");
		expect(running).toMatchObject({ failure: null, generation: 1 });
		// A frame that is not the node protocol is ignored, the tunnel stays.
		(cp as unknown as { socket: ServerWebSocket<Connection> }).socket.send(
			"{not json"
		);
		cp.send({ ts: 7, type: "ping" });
		await waitFor(() => cp.of("pong").some((pong) => pong.ts === 7));
	});

	test("dials again after the connection drops and says hello again", async () => {
		const cp = control as FakeControlPlane;
		await start(cp);
		await waitFor(() => cp.of("node.hello").length === 1);
		cp.drop();
		await waitFor(() => cp.of("node.hello").length === 2, {
			timeoutMs: 10_000,
		});
		expect(cp.connections).toHaveLength(2);
	});
});
