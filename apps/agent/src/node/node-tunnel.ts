import {
	type ControlToNodeAgent,
	ControlToNodeAgentSchema,
	type NodeAgentToControl,
} from "@alchemy/shared/nodes";
import { HEARTBEAT_INTERVAL_MS } from "@alchemy/shared/protocol";

import { createLogger } from "../log";
import { backoffDelay } from "../tunnel";

const log = createLogger("node:tunnel");

/** Close and reconnect when nothing was received for this long. */
const DEAD_AFTER_MS = HEARTBEAT_INTERVAL_MS * 4;
/** A connection that lived this long resets the backoff. */
const STABLE_AFTER_MS = 10_000;

export interface NodeTunnelOptions {
	agentVersion: string;
	/** Every frame from the control plane except pings (answered here). */
	onMessage: (message: ControlToNodeAgent) => void;
	serverId: string;
	token: string;
	url: string;
}

/**
 * The node agent's tunnel to the control plane: the same path and
 * credentials as a game agent's (`x-server-id` the node id, the bearer
 * its token), the node protocol of `@alchemy/shared/nodes` on it. Says
 * hello on every connect, answers pings, reconnects with the game
 * tunnel's jittered backoff, and drops a connection silent for four
 * heartbeats.
 */
export class NodeTunnel {
	private readonly options: NodeTunnelOptions;
	private ws: WebSocket | null = null;
	private stopped = false;
	private attempt = 0;
	private openedAt = 0;
	private lastReceived = 0;
	private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
	private watchdog: ReturnType<typeof setInterval> | null = null;

	constructor(options: NodeTunnelOptions) {
		this.options = options;
	}

	get connected(): boolean {
		return this.ws?.readyState === WebSocket.OPEN;
	}

	start(): void {
		this.stopped = false;
		this.connect();
		this.watchdog = setInterval(() => {
			if (this.connected && Date.now() - this.lastReceived > DEAD_AFTER_MS) {
				log.warn("no traffic from the control plane; reconnecting");
				this.ws?.close(4000, "heartbeat timeout");
			}
		}, HEARTBEAT_INTERVAL_MS);
	}

	stop(): void {
		this.stopped = true;
		if (this.reconnectTimer) {
			clearTimeout(this.reconnectTimer);
			this.reconnectTimer = null;
		}
		if (this.watchdog) {
			clearInterval(this.watchdog);
			this.watchdog = null;
		}
		try {
			this.ws?.close(1000, "agent shutting down");
		} catch {
			// Already closed.
		}
		this.ws = null;
	}

	/** Send a frame now; false when not connected (reports are sent again later). */
	send(message: NodeAgentToControl): boolean {
		if (!(this.ws && this.connected)) {
			return false;
		}
		try {
			this.ws.send(JSON.stringify(message));
			return true;
		} catch (error) {
			log.warn("send failed", error);
			return false;
		}
	}

	private connect(): void {
		if (this.stopped) {
			return;
		}
		let ws: WebSocket;
		try {
			ws = new WebSocket(this.options.url, {
				headers: {
					Authorization: `Bearer ${this.options.token}`,
					"X-Server-Id": this.options.serverId,
				},
			} as unknown as string[]);
		} catch (error) {
			log.warn("failed to create websocket", error);
			this.scheduleReconnect();
			return;
		}
		this.ws = ws;
		ws.addEventListener("open", () => {
			if (this.ws !== ws) {
				return;
			}
			this.openedAt = Date.now();
			this.lastReceived = Date.now();
			log.info("tunnel connected");
			this.send({
				agentVersion: this.options.agentVersion,
				type: "node.hello",
			});
		});
		ws.addEventListener("message", (event) => {
			if (this.ws !== ws) {
				return;
			}
			this.lastReceived = Date.now();
			this.receive(event.data);
		});
		ws.addEventListener("close", (event) => {
			if (this.ws !== ws) {
				return;
			}
			log.info("tunnel closed", { code: event.code, reason: event.reason });
			const lived = this.openedAt ? Date.now() - this.openedAt : 0;
			if (lived >= STABLE_AFTER_MS) {
				this.attempt = 0;
			}
			this.ws = null;
			this.openedAt = 0;
			this.scheduleReconnect();
		});
		ws.addEventListener("error", () => {
			// "close" always follows.
		});
	}

	private scheduleReconnect(): void {
		if (this.stopped || this.reconnectTimer) {
			return;
		}
		const delay = backoffDelay(this.attempt);
		this.attempt += 1;
		this.reconnectTimer = setTimeout(() => {
			this.reconnectTimer = null;
			this.connect();
		}, delay);
	}

	private receive(data: unknown): void {
		let raw: unknown;
		try {
			raw = JSON.parse(
				typeof data === "string"
					? data
					: new TextDecoder().decode(data as ArrayBuffer)
			);
		} catch {
			log.warn("ignoring a non-JSON frame");
			return;
		}
		const parsed = ControlToNodeAgentSchema.safeParse(raw);
		if (!parsed.success) {
			log.warn("ignoring an invalid frame");
			return;
		}
		if (parsed.data.type === "ping") {
			this.send({ ts: parsed.data.ts, type: "pong" });
			return;
		}
		try {
			this.options.onMessage(parsed.data);
		} catch (error) {
			log.error("message handler threw", error);
		}
	}
}
