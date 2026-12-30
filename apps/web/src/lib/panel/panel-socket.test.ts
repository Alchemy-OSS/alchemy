import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { FALLBACK_AFTER_FAILURES, openPanelSocket } from "./panel-socket";

/** Stands in for the browser's WebSocket; the test opens and drops it. */
class FakeSocket {
	static readonly CONNECTING = 0;
	static readonly OPEN = 1;
	static last: FakeSocket;
	onclose: ((event: { code: number }) => void) | null = null;
	onopen: (() => void) | null = null;
	readyState = FakeSocket.CONNECTING;

	constructor() {
		FakeSocket.last = this;
	}

	close() {
		this.readyState = 3;
	}

	drop() {
		this.close();
		this.onclose?.({ code: 1006 });
	}

	open() {
		this.readyState = FakeSocket.OPEN;
		this.onopen?.();
	}
}

const saved = {
	document: globalThis.document,
	setTimeout: globalThis.setTimeout,
	WebSocket: globalThis.WebSocket,
	window: globalThis.window,
};
let delays: number[] = [];
let retry: () => void = () => undefined;

beforeEach(() => {
	delays = [];
	const target = {
		addEventListener: () => undefined,
		removeEventListener: () => undefined,
	};
	Object.assign(globalThis, {
		document: target,
		setTimeout: (run: () => void, delay: number) => {
			delays.push(delay);
			retry = run;
			return 0;
		},
		WebSocket: FakeSocket,
		window: target,
	});
});

afterEach(() => {
	Object.assign(globalThis, saved);
});

function open() {
	const fallbacks: boolean[] = [];
	const socket = openPanelSocket("ws://localhost", {
		canRetry: () => true,
		onDrop: () => undefined,
		onFallback: (fallback) => fallbacks.push(fallback),
		onFrame: () => undefined,
		onRetry: () => undefined,
		onStatus: () => undefined,
	});
	return { fallbacks, socket };
}

describe("openPanelSocket", () => {
	test("#138: a refused first connection falls back at once, and retries soon", () => {
		const { fallbacks, socket } = open();
		FakeSocket.last.drop();
		expect(fallbacks).toEqual([true]);
		expect(delays[0]).toBeLessThanOrEqual(1000);
		for (let i = 1; i < FALLBACK_AFTER_FAILURES; i += 1) {
			retry();
			FakeSocket.last.drop();
		}
		expect(delays.at(-1)).toBe(60_000);
		retry();
		FakeSocket.last.open();
		expect(fallbacks).toEqual([true, false]);
		socket.close();
	});

	test("a drop after a good connection waits for more failures", () => {
		const { fallbacks, socket } = open();
		FakeSocket.last.open();
		for (let i = 1; i < FALLBACK_AFTER_FAILURES; i += 1) {
			FakeSocket.last.drop();
			retry();
		}
		expect(fallbacks).toEqual([]);
		FakeSocket.last.drop();
		expect(fallbacks).toEqual([true]);
		socket.close();
	});
});
