import { ApiError } from "./errors";
import type { HttpClient } from "./http";
import type {
	ClientSocketMessage,
	PowerAction,
	ServerSocketMessage,
} from "./types";

type MessageOf<T extends ServerSocketMessage["type"]> = Extract<
	ServerSocketMessage,
	{ type: T }
>;

/**
 * One optional handler per frame type (`console`, `stats`, `power`,
 * `server`, `players`, ...), plus connection events.
 */
export type LiveHandlers = {
	[T in ServerSocketMessage["type"]]?: (message: MessageOf<T>) => void;
} & LiveEvents;

export interface LiveEvents {
	/** The connection ended for good: `close()` was called or access was removed. */
	onClose?: (info: { code: number; reason: string }) => void;
	/**
	 * A connection attempt failed. A retry follows, unless `reconnect` is off
	 * or the API refused access (then `onClose` follows).
	 */
	onError?: (error: unknown) => void;
	/** Every frame, including types this SDK version does not know yet. */
	onMessage?: (message: ServerSocketMessage) => void;
	/** Connected (again). An `init` frame with the current state follows. */
	onOpen?: () => void;
	/** Milliseconds between keep-alive pings. Default 25 000. */
	pingIntervalMs?: number;
	/** Reconnect after a dropped connection. Default true. */
	reconnect?: boolean;
	/** A WebSocket constructor to use instead of the global one. */
	WebSocket?: typeof WebSocket;
}

/** Close code the API sends when the caller's access to the server ended. */
export const ACCESS_REMOVED = 4403;
/** Refusals of a ticket that a retry cannot change: no valid key, no access, no server. */
const NO_ACCESS_STATUSES = new Set([401, 403, 404]);
/** A ticket is a quick request: a stuck one must not hold up the reconnect. */
const TICKET_TIMEOUT_MS = 30_000;
const NORMAL_CLOSURE = 1000;
const PING_INTERVAL_MS = 25_000;
const RECONNECT_MIN_MS = 1000;
const RECONNECT_MAX_MS = 30_000;
const SOCKET_OPEN = 1;
const HTTP_SCHEME = /^http/;

/**
 * The live connection of one server. Each (re)connection uses a fresh
 * single-use ticket, so the API key itself is never put in a URL.
 */
export class LiveConnection {
	/** Resolves once the connection has ended for good. */
	readonly closed: Promise<void>;
	#attempt = 0;
	#closedByUser = false;
	#finished = false;
	readonly #handlers: LiveHandlers;
	readonly #http: HttpClient;
	#ping: ReturnType<typeof setInterval> | undefined;
	#resolveClosed: () => void = () => undefined;
	#retry: ReturnType<typeof setTimeout> | undefined;
	readonly #serverId: string;
	#socket: WebSocket | undefined;

	constructor(http: HttpClient, serverId: string, handlers: LiveHandlers) {
		this.#http = http;
		this.#serverId = serverId;
		this.#handlers = handlers;
		this.closed = new Promise((resolve) => {
			this.#resolveClosed = resolve;
		});
		this.#open();
	}

	/** Whether frames can be sent right now. */
	get connected(): boolean {
		return this.#socket?.readyState === SOCKET_OPEN;
	}

	/** Send a frame. Returns false when the connection is not open. */
	send(message: ClientSocketMessage): boolean {
		if (!this.connected) {
			return false;
		}
		this.#socket?.send(JSON.stringify(message));
		return true;
	}

	/** Run a console command (needs `console.write`). */
	command(command: string): boolean {
		return this.send({ command, type: "command" });
	}

	/** Start, stop, restart or kill the game (needs `power`). */
	power(action: PowerAction): boolean {
		return this.send({ action, type: "power" });
	}

	/** End the connection and stop reconnecting. */
	close(): void {
		this.#closedByUser = true;
		clearTimeout(this.#retry);
		if (this.#socket) {
			this.#socket.close(NORMAL_CLOSURE);
		} else {
			this.#finish({ code: NORMAL_CLOSURE, reason: "closed" });
		}
	}

	async #open(): Promise<void> {
		try {
			const { url } = await this.#http.request("post", "/api/ws-ticket", {
				body: { serverId: this.#serverId },
				timeoutMs: TICKET_TIMEOUT_MS,
			});
			if (this.#closedByUser) {
				return;
			}
			const Socket = this.#handlers.WebSocket ?? globalThis.WebSocket;
			const socket = new Socket(
				this.#http.baseUrl.replace(HTTP_SCHEME, "ws") + url
			);
			this.#socket = socket;
			socket.addEventListener("open", () => this.#onOpen());
			socket.addEventListener("message", (event) =>
				this.#onMessage(event.data)
			);
			socket.addEventListener("close", (event) => this.#onClose(event));
			// A failed connection also fires "close", which schedules the retry.
			socket.addEventListener("error", (event) =>
				this.#handlers.onError?.(event)
			);
		} catch (error) {
			if (this.#closedByUser) {
				return;
			}
			this.#handlers.onError?.(error);
			this.#onClose(
				error instanceof ApiError && NO_ACCESS_STATUSES.has(error.status)
					? { code: ACCESS_REMOVED, reason: error.message }
					: { code: 0, reason: "connect failed" }
			);
		}
	}

	#onOpen(): void {
		this.#attempt = 0;
		this.#ping = setInterval(
			() => this.send({ type: "ping" }),
			this.#handlers.pingIntervalMs ?? PING_INTERVAL_MS
		);
		this.#handlers.onOpen?.();
	}

	#onMessage(data: unknown): void {
		let message: ServerSocketMessage;
		try {
			message = JSON.parse(String(data)) as ServerSocketMessage;
		} catch {
			return;
		}
		this.#handlers.onMessage?.(message);
		// Only the handlers the caller passed in: a frame type such as
		// "toString" or "constructor" must not reach Object.prototype.
		if (
			typeof message?.type !== "string" ||
			!Object.hasOwn(this.#handlers, message.type)
		) {
			return;
		}
		const handler = this.#handlers[message.type] as
			| ((frame: ServerSocketMessage) => void)
			| undefined;
		if (typeof handler === "function") {
			handler(message);
		}
	}

	#onClose(info: { code: number; reason: string }): void {
		clearInterval(this.#ping);
		this.#socket = undefined;
		const final =
			this.#closedByUser ||
			info.code === ACCESS_REMOVED ||
			this.#handlers.reconnect === false;
		if (final) {
			this.#finish(info);
			return;
		}
		const delay = Math.min(
			RECONNECT_MAX_MS,
			RECONNECT_MIN_MS * 2 ** this.#attempt
		);
		this.#attempt += 1;
		this.#retry = setTimeout(
			() => this.#open(),
			delay * (0.5 + Math.random() / 2)
		);
	}

	#finish(info: { code: number; reason: string }): void {
		if (this.#finished) {
			return;
		}
		this.#finished = true;
		this.#handlers.onClose?.({ code: info.code, reason: info.reason });
		this.#resolveClosed();
	}
}
