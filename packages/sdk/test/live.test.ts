import { describe, expect, jest, spyOn, test } from "bun:test";
import { Alchemy } from "../src/index";

const KEY = "agc_test_0123456789abcdefghijklmnopqrstuvwxyzABCDEF";

type Listener = (event: { code: number; data: string; reason: string }) => void;

/** A stand-in for the WebSocket class that the test drives by hand. */
class FakeSocket {
	static instances: FakeSocket[] = [];
	readonly listeners = new Map<string, Listener[]>();
	readyState = 0;
	readonly sent: string[] = [];
	readonly url: string;

	constructor(url: string) {
		this.url = url;
		FakeSocket.instances.push(this);
	}

	addEventListener(type: string, listener: Listener): void {
		this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
	}

	emit(type: string, event: Partial<Parameters<Listener>[0]> = {}): void {
		for (const listener of this.listeners.get(type) ?? []) {
			listener({ code: 1006, data: "", reason: "", ...event });
		}
	}

	open(): void {
		this.readyState = 1;
		this.emit("open");
	}

	send(data: string): void {
		this.sent.push(data);
	}

	close(code = 1000): void {
		this.readyState = 3;
		this.emit("close", { code });
	}
}

function setup() {
	FakeSocket.instances = [];
	let tickets = 0;
	const requests: { auth: string | null; url: string }[] = [];
	const fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
		tickets += 1;
		requests.push({
			auth: new Headers(init?.headers).get("authorization"),
			url: String(input),
		});
		return Promise.resolve(
			Response.json({
				expiresAt: "2026-11-28T00:00:30.000Z",
				ticket: `wst_${tickets}`,
				url: `/api/servers/s1/ws?ticket=wst_${tickets}`,
			})
		);
	}) as typeof globalThis.fetch;
	const client = new Alchemy({
		apiKey: KEY,
		baseUrl: "https://api.test",
		fetch,
	});
	return { client, requests };
}

const WebSocketClass = FakeSocket as unknown as typeof WebSocket;
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("live connection", () => {
	test("connects with a single-use ticket, never with the key in the URL", async () => {
		const { client, requests } = setup();
		const live = client.servers.connect("s1", { WebSocket: WebSocketClass });
		await settle();
		expect(requests[0]?.url).toBe("https://api.test/api/ws-ticket");
		expect(requests[0]?.auth).toBe(`Bearer ${KEY}`);
		const [socket] = FakeSocket.instances;
		expect(socket?.url).toBe("wss://api.test/api/servers/s1/ws?ticket=wst_1");
		expect(socket?.url).not.toContain(KEY);
		live.close();
	});

	test("routes frames to their handlers and sends commands", async () => {
		const { client } = setup();
		const lines: string[] = [];
		const types: string[] = [];
		let opened = 0;
		const live = client.servers.connect("s1", {
			console: (frame) => lines.push(...frame.lines),
			onMessage: (frame) => types.push(frame.type),
			onOpen: () => {
				opened += 1;
			},
			WebSocket: WebSocketClass,
		});
		await settle();
		const [socket] = FakeSocket.instances;
		expect(live.command("list")).toBe(false);
		socket?.open();
		expect(opened).toBe(1);
		socket?.emit("message", {
			data: JSON.stringify({ lines: ["hello"], type: "console" }),
		});
		socket?.emit("message", { data: JSON.stringify({ type: "future-frame" }) });
		socket?.emit("message", { data: "not json" });
		expect(lines).toEqual(["hello"]);
		expect(types).toEqual(["console", "future-frame"]);
		expect(live.command("list")).toBe(true);
		expect(live.power("restart")).toBe(true);
		expect(socket?.sent).toEqual([
			'{"command":"list","type":"command"}',
			'{"action":"restart","type":"power"}',
		]);
		live.close();
		await live.closed;
	});

	test("does not reconnect after close() or after access was removed", async () => {
		const first = setup();
		const closedByUser = first.client.servers.connect("s1", {
			WebSocket: WebSocketClass,
		});
		await settle();
		FakeSocket.instances[0]?.open();
		closedByUser.close();
		await closedByUser.closed;
		expect(FakeSocket.instances).toHaveLength(1);

		const second = setup();
		let closeCode = 0;
		const removed = second.client.servers.connect("s1", {
			onClose: ({ code }) => {
				closeCode = code;
			},
			WebSocket: WebSocketClass,
		});
		await settle();
		FakeSocket.instances[0]?.open();
		FakeSocket.instances[0]?.emit("close", { code: 4403 });
		await removed.closed;
		expect(closeCode).toBe(4403);
		expect(FakeSocket.instances).toHaveLength(1);
	});

	test("reconnects after a drop with a fresh ticket", async () => {
		const { client, requests } = setup();
		const live = client.servers.connect("s1", { WebSocket: WebSocketClass });
		await settle();
		FakeSocket.instances[0]?.open();
		// The first retry waits between 0.5 and 1 second; the lowest jitter
		// makes it exactly 0.5 s, on a fake clock.
		const jitter = spyOn(Math, "random").mockReturnValue(0);
		jest.useFakeTimers();
		try {
			FakeSocket.instances[0]?.emit("close", { code: 1006 });
			jest.advanceTimersByTime(499);
			expect(FakeSocket.instances).toHaveLength(1);
			jest.advanceTimersByTime(1);
		} finally {
			jest.useRealTimers();
			jitter.mockRestore();
		}
		await settle();
		expect(requests).toHaveLength(2);
		expect(FakeSocket.instances[1]?.url).toContain("ticket=wst_2");
		live.close();
		await live.closed;
	});
});
