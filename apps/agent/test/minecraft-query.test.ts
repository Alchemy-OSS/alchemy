import { afterEach, describe, expect, test } from "bun:test";
import type { Socket, TCPSocketListener } from "bun";

import {
	decodeVarInt,
	encodeVarInt,
	packet,
	queryMinecraft,
} from "../src/query/minecraft";

/*
 * The player count the panel shows comes from a Server List Ping to the
 * game. Whatever the game answers (or does not), the query resolves to a
 * count or null; it never throws and never hangs past its timeout.
 */

const listeners: TCPSocketListener<unknown>[] = [];

/** A loopback "game" that answers the first request bytes with `reply`. */
const fakeGame = (reply: (socket: Socket<unknown>) => void): number => {
	const listener = Bun.listen({
		hostname: "127.0.0.1",
		port: 0,
		socket: {
			data: (socket) => reply(socket),
		},
	});
	listeners.push(listener);
	return listener.port;
};

/** A status response packet carrying `body` as its JSON string. */
const statusPacket = (body: string, id = 0x00): Uint8Array => {
	const json = new TextEncoder().encode(body);
	const payload = new Uint8Array([...encodeVarInt(json.length), ...json]);
	return packet(id, payload);
};

afterEach(() => {
	for (const listener of listeners.splice(0)) {
		listener.stop(true);
	}
});

describe("queryMinecraft", () => {
	test("reads online and max players from the status JSON", async () => {
		const port = fakeGame((socket) => {
			socket.write(
				statusPacket('{"players":{"max":20,"online":3},"version":{}}')
			);
		});
		expect(await queryMinecraft("127.0.0.1", port)).toEqual({
			max: 20,
			online: 3,
		});
	});

	test("a reply split across packets is put back together", async () => {
		const reply = statusPacket('{"players":{"max":8,"online":1}}');
		const port = fakeGame((socket) => {
			socket.write(reply.subarray(0, 3));
			setImmediate(() => socket.write(reply.subarray(3)));
		});
		expect(await queryMinecraft("127.0.0.1", port)).toEqual({
			max: 8,
			online: 1,
		});
	});

	test("missing or non-numeric player counts give null", async () => {
		for (const body of [
			'{"version":{}}',
			'{"players":{"max":"many","online":1}}',
			'{"players":null}',
		]) {
			const port = fakeGame((socket) => {
				socket.write(statusPacket(body));
			});
			expect([body, await queryMinecraft("127.0.0.1", port)]).toEqual([
				body,
				null,
			]);
		}
	});

	test("a wrong packet id or a body that is not JSON gives null", async () => {
		const wrongId = fakeGame((socket) => {
			socket.write(statusPacket('{"players":{"max":1,"online":1}}', 0x01));
		});
		expect(await queryMinecraft("127.0.0.1", wrongId)).toBeNull();
		const notJson = fakeGame((socket) => {
			socket.write(statusPacket("<html>proxy error</html>"));
		});
		expect(await queryMinecraft("127.0.0.1", notJson)).toBeNull();
	});

	test("a reply that never completes stops at 1 MiB", async () => {
		const port = fakeGame((socket) => {
			// Claims a 2 MiB packet, then sends more than 1 MiB of it.
			socket.write(encodeVarInt(2 * 1024 * 1024));
			socket.write(new Uint8Array(1024 * 1024 + 1));
		});
		expect(await queryMinecraft("127.0.0.1", port, 5000)).toBeNull();
	});

	test("a game that closes, or never answers, gives null", async () => {
		const closes = fakeGame((socket) => socket.end());
		expect(await queryMinecraft("127.0.0.1", closes)).toBeNull();
		const silent = fakeGame(() => undefined);
		const started = performance.now();
		expect(await queryMinecraft("127.0.0.1", silent, 50)).toBeNull();
		expect(performance.now() - started).toBeLessThan(2000);
	});

	test("nothing listening gives null", async () => {
		const port = fakeGame(() => undefined);
		listeners.pop()?.stop(true);
		expect(await queryMinecraft("127.0.0.1", port)).toBeNull();
	});
});

describe("decodeVarInt bounds", () => {
	test("more than five bytes is refused, fewer than needed waits", () => {
		expect(() =>
			decodeVarInt(new Uint8Array([0x80, 0x80, 0x80, 0x80, 0x80, 0x01]), 0)
		).toThrow("VarInt too long");
		expect(decodeVarInt(new Uint8Array([0x80, 0x80]), 0)).toBeNull();
	});
});
