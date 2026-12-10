import {
	type ControlToNodeAgent,
	ControlToNodeAgentSchema,
	type NodeAgentToControl,
	type NodeAgentWorkload,
} from "@alchemy/shared/nodes";
import { AGENT_CONNECT_PATH } from "@alchemy/shared/protocol";

import { type FakeArm, type FakeArmResource, VM_SEGMENT } from "./fake-arm";

/**
 * Node agents of the fake VMs of `bun run dev:fake-azure`: for every
 * running VM whose user data says `AGENT_ROLE=node`, one agent dials the
 * control plane's agent tunnel with the token of that start (as the real
 * agent does, apps/agent/src/node), says hello, answers pings, keeps the
 * workload it is sent and reports it running and healthy at once. A
 * deallocated or deleted VM drops its agent; a start with a fresh token
 * dials again with it. Nothing is pulled or run.
 */

/** What a fake VM's agent was given and where it stands. */
export interface FakeVmView {
	/** `connected` once the tunnel is open; `connecting` while it dials. */
	agent: "connected" | "connecting" | "off";
	nodeId: string | null;
	powerState: string | null;
	tags: Record<string, string>;
	vm: string;
	/** The last workload the control plane sent (env included: fake values only). */
	workload: NodeAgentWorkload | null;
}

interface AgentEnv {
	controlPlaneUrl: string;
	nodeId: string;
	role: string;
	token: string;
}

interface Connection {
	open: boolean;
	token: string;
	ws: WebSocket;
}

const RECONNECT_MS = 1000;
const TRAILING_SLASHES = /\/+$/;

/** The `AGENT_*` lines of a VM's user data (base64), or null without them. */
export function agentEnvOf(vm: FakeArmResource): AgentEnv | null {
	const userData = vm.properties?.userData;
	if (typeof userData !== "string") {
		return null;
	}
	const values = new Map<string, string>();
	for (const line of Buffer.from(userData, "base64")
		.toString("utf8")
		.split("\n")) {
		const index = line.indexOf("=");
		if (index > 0) {
			values.set(line.slice(0, index), line.slice(index + 1));
		}
	}
	const controlPlaneUrl = values.get("AGENT_CONTROL_PLANE_URL");
	const nodeId = values.get("AGENT_SERVER_ID");
	const token = values.get("AGENT_TOKEN");
	if (!(controlPlaneUrl && nodeId && token)) {
		return null;
	}
	return {
		controlPlaneUrl,
		nodeId,
		role: values.get("AGENT_ROLE") ?? "game",
		token,
	};
}

/** The agent tunnel URL of a control plane base URL (as the agent builds it). */
function tunnelUrlOf(controlPlaneUrl: string): string {
	const url = new URL(controlPlaneUrl);
	url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
	url.pathname = `${url.pathname.replace(TRAILING_SLASHES, "")}${AGENT_CONNECT_PATH}`;
	url.search = "";
	return url.toString();
}

export class FakeNodeAgents {
	private readonly arm: FakeArm;
	private readonly connections = new Map<string, Connection>();
	private readonly workloads = new Map<string, NodeAgentWorkload | null>();
	private readonly retry = new Map<string, ReturnType<typeof setTimeout>>();
	private stopped = false;

	constructor(arm: FakeArm) {
		this.arm = arm;
		arm.onChange = () => this.reconcile();
	}

	/** Every fake VM, its agent and the workload it was given. */
	vms(): FakeVmView[] {
		const views: FakeVmView[] = [];
		for (const [path, vm] of this.vmEntries()) {
			const env = agentEnvOf(vm);
			views.push({
				agent: this.agentState(path),
				nodeId: env?.nodeId ?? null,
				powerState: this.arm.powerStates.get(path) ?? null,
				tags: (vm.tags as Record<string, string> | undefined) ?? {},
				vm: path.slice(path.lastIndexOf("/") + 1),
				workload: this.workloads.get(path) ?? null,
			});
		}
		return views;
	}

	private agentState(path: string): FakeVmView["agent"] {
		const connection = this.connections.get(path);
		if (!connection) {
			return "off";
		}
		return connection.open ? "connected" : "connecting";
	}

	/** Close every agent connection. */
	stop(): void {
		this.stopped = true;
		for (const timer of this.retry.values()) {
			clearTimeout(timer);
		}
		for (const path of [...this.connections.keys()]) {
			this.drop(path);
		}
	}

	/** Dial for every running node VM, hang up for the rest. */
	reconcile(): void {
		if (this.stopped) {
			return;
		}
		const wanted = new Map<string, AgentEnv>();
		for (const [path, vm] of this.vmEntries()) {
			const env = agentEnvOf(vm);
			if (
				env?.role === "node" &&
				this.arm.powerStates.get(path) === "running"
			) {
				wanted.set(path, env);
			}
		}
		for (const [path, connection] of this.connections) {
			if (wanted.get(path)?.token !== connection.token) {
				this.drop(path);
			}
		}
		for (const [path, env] of wanted) {
			if (!this.connections.has(path)) {
				this.dial(path, env);
			}
		}
	}

	private vmEntries(): [string, FakeArmResource][] {
		return [...this.arm.resources].filter(
			([path]) =>
				path.includes(VM_SEGMENT) &&
				!path.slice(path.indexOf(VM_SEGMENT) + VM_SEGMENT.length).includes("/")
		);
	}

	private drop(path: string): void {
		const connection = this.connections.get(path);
		this.connections.delete(path);
		connection?.ws.close();
	}

	private dial(path: string, env: AgentEnv): void {
		const ws = new WebSocket(tunnelUrlOf(env.controlPlaneUrl), {
			headers: {
				Authorization: `Bearer ${env.token}`,
				"X-Server-Id": env.nodeId,
			},
		} as unknown as string[]);
		const connection: Connection = { open: false, token: env.token, ws };
		this.connections.set(path, connection);
		const send = (message: NodeAgentToControl) =>
			ws.send(JSON.stringify(message));
		ws.addEventListener("open", () => {
			connection.open = true;
			send({ agentVersion: "fake-azure", type: "node.hello" });
		});
		ws.addEventListener("message", (event) => {
			let frame: unknown = null;
			try {
				frame = JSON.parse(String(event.data));
			} catch {
				// Not JSON: the control plane never sends that; ignore it.
			}
			const parsed = ControlToNodeAgentSchema.safeParse(frame);
			if (parsed.success) {
				this.handle(path, parsed.data, send);
			}
		});
		ws.addEventListener("close", () => {
			if (this.connections.get(path) !== connection) {
				return;
			}
			// Refused (the node is not running yet) or cut: dial again later.
			this.connections.delete(path);
			this.retry.set(
				path,
				setTimeout(() => {
					this.retry.delete(path);
					this.reconcile();
				}, RECONNECT_MS)
			);
		});
	}

	private handle(
		path: string,
		message: ControlToNodeAgent,
		send: (message: NodeAgentToControl) => void
	): void {
		if (message.type === "ping") {
			send({ ts: message.ts, type: "pong" });
			return;
		}
		this.workloads.set(path, message.workload);
		if (!message.workload) {
			return;
		}
		send({
			failure: null,
			generation: message.workload.generation,
			healthyAt: Date.now(),
			// A named node's front "answers" at once: nothing listens here.
			httpsReadyAt: message.workload.https ? Date.now() : null,
			limitHit: null,
			restarts: 0,
			state: "running",
			type: "node.status",
			usage: { cpuSecondsLast24h: 0, egressBytesThisMonth: 0 },
		});
	}
}
