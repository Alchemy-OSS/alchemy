import {
	type ClientSocketMessage,
	type ServerSocketMessage,
	ServerSocketMessageSchema,
} from "@alchemy/shared/api";

const PING_INTERVAL_MS = 25_000;
const BACKOFF_BASE_MS = 1000;
const BACKOFF_MAX_MS = 15_000;
/** Between tries once the panel refreshes over plain requests instead (#65). */
const BACKOFF_FALLBACK_MS = 60_000;
/**
 * Failed tries in a row before that fallback, once a connection had opened.
 * The first connection of a page falls back right away: it has nothing to
 * show yet, so waiting only leaves the numbers empty (#138).
 */
export const FALLBACK_AFTER_FAILURES = 3;

export type SocketStatus = "connecting" | "open" | "closed";

export interface PanelSocketEvents {
	/** False once reconnecting must stop for good (access removed). */
	canRetry: () => boolean;
	/** The socket closed on its own; `code` is the WebSocket close code. */
	onDrop: (code: number) => void;
	/**
	 * True after `FALLBACK_AFTER_FAILURES` failed tries in a row (the
	 * connection is refused or down), or after the first one when none ever
	 * opened; false again once one opens. After that many failed tries the
	 * socket only tries again every minute.
	 */
	onFallback: (fallback: boolean) => void;
	onFrame: (frame: ServerSocketMessage) => void;
	/** Reconnect attempts since the last successful connection. */
	onRetry: (attempt: number) => void;
	onStatus: (status: SocketStatus) => void;
}

export interface PanelSocket {
	/** Close for good: no reconnect, no more events. */
	close: () => void;
	/** Send over the socket when it is open; false when it is not. */
	send: (message: ClientSocketMessage) => boolean;
}

function parseFrame(raw: unknown): ServerSocketMessage | null {
	if (typeof raw !== "string") {
		return null;
	}
	try {
		const parsed = ServerSocketMessageSchema.safeParse(JSON.parse(raw));
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}

function backoffDelay(attempt: number): number {
	const exp = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** attempt);
	// Full jitter in the upper half avoids reconnect stampedes after a deploy.
	return Math.round(exp / 2 + Math.random() * (exp / 2));
}

/**
 * Opens the panel's WebSocket and keeps it open: pings while connected,
 * reconnects with backoff after a drop, and right away when the browser
 * comes back online or the tab becomes visible again.
 */
export function openPanelSocket(
	url: string,
	events: PanelSocketEvents
): PanelSocket {
	let disposed = false;
	let attempt = 0;
	/** Failed tries since the last open; unlike `attempt`, a manual retry keeps it. */
	let failures = 0;
	let fallback = false;
	let everOpened = false;
	let socket: WebSocket | null = null;
	let retryTimer: ReturnType<typeof setTimeout> | undefined;
	let pingTimer: ReturnType<typeof setInterval> | undefined;

	const setFallback = (next: boolean) => {
		if (fallback !== next) {
			fallback = next;
			events.onFallback(next);
		}
	};

	const countFailure = () => {
		failures += 1;
		if (!everOpened || failures >= FALLBACK_AFTER_FAILURES) {
			setFallback(true);
		}
	};

	const scheduleReconnect = () => {
		if (disposed || !events.canRetry()) {
			return;
		}
		const delay =
			failures >= FALLBACK_AFTER_FAILURES
				? BACKOFF_FALLBACK_MS
				: backoffDelay(attempt);
		attempt += 1;
		events.onRetry(attempt);
		retryTimer = setTimeout(connect, delay);
	};

	function connect() {
		if (disposed) {
			return;
		}
		clearTimeout(retryTimer);
		events.onStatus("connecting");
		let ws: WebSocket;
		try {
			ws = new WebSocket(url);
		} catch {
			countFailure();
			scheduleReconnect();
			return;
		}
		socket = ws;
		ws.onopen = () => {
			if (disposed) {
				return;
			}
			attempt = 0;
			everOpened = true;
			failures = 0;
			setFallback(false);
			events.onRetry(0);
			events.onStatus("open");
			clearInterval(pingTimer);
			pingTimer = setInterval(() => {
				if (ws.readyState === WebSocket.OPEN) {
					ws.send(
						JSON.stringify({ type: "ping" } satisfies ClientSocketMessage)
					);
				}
			}, PING_INTERVAL_MS);
		};
		ws.onmessage = (event) => {
			const frame = parseFrame(event.data);
			if (frame) {
				events.onFrame(frame);
			}
		};
		ws.onclose = (event) => {
			clearInterval(pingTimer);
			if (socket === ws) {
				socket = null;
			}
			if (disposed) {
				return;
			}
			events.onStatus("closed");
			if (!events.canRetry()) {
				return;
			}
			countFailure();
			events.onDrop(event.code);
			scheduleReconnect();
		};
		ws.onerror = () => {
			// onclose follows; nothing to do here.
		};
	}

	const reconnectNow = () => {
		if (disposed) {
			return;
		}
		if (
			socket &&
			(socket.readyState === WebSocket.OPEN ||
				socket.readyState === WebSocket.CONNECTING)
		) {
			return;
		}
		attempt = 0;
		connect();
	};
	const onVisible = () => {
		if (document.visibilityState === "visible") {
			reconnectNow();
		}
	};

	connect();
	window.addEventListener("online", reconnectNow);
	document.addEventListener("visibilitychange", onVisible);

	return {
		close: () => {
			disposed = true;
			clearTimeout(retryTimer);
			clearInterval(pingTimer);
			window.removeEventListener("online", reconnectNow);
			document.removeEventListener("visibilitychange", onVisible);
			const ws = socket;
			socket = null;
			if (ws) {
				ws.onclose = null;
				ws.onmessage = null;
				ws.onopen = null;
				ws.close(1000, "panel closed");
			}
		},
		send: (message) => {
			if (socket && socket.readyState === WebSocket.OPEN) {
				socket.send(JSON.stringify(message));
				return true;
			}
			return false;
		},
	};
}
