import { describe, expect, test } from "bun:test";
import type { ServerSocketMessage } from "@alchemy/shared/api";
import type { AgentEvent, GameRuntimeConfig } from "@alchemy/shared/protocol";

import { ServerBus } from "../src/realtime/bus";
import { createConsoleArrival } from "../src/tunnel/console-arrival";
import { type AgentSocket, TunnelHub } from "../src/tunnel/hub";

const SERVER = "s1";

const CONFIG = {
	autoStart: true,
	container: { capAdd: ["CHOWN"], pidsLimit: 2048 },
	cpuLimit: 2,
	dataMountPath: "/data",
	env: {},
	fileOwner: "1000:1000",
	gameId: "minecraft-java",
	image: "itzg/minecraft-server:latest",
	memoryLimitMb: 1024,
	ports: [{ port: 25_565, protocol: "tcp", public: true }],
	query: "minecraft",
	startedPattern: "Done",
	stopCommand: "stop",
} satisfies GameRuntimeConfig;

const HELLO = JSON.stringify({
	agentVersion: "7.0.0",
	features: [],
	hostname: "vm",
	protocolVersion: 1,
	publicIpv4: "1.2.3.4",
	publicIpv6: null,
	serverId: SERVER,
	state: "running",
	type: "hello",
});

const eventFrame = (payload: AgentEvent) =>
	JSON.stringify({ payload, ts: Date.now(), type: "event" });

const silentSocket: AgentSocket = {
	close: () => undefined,
	send: () => undefined,
};

/**
 * Real hub and bus with the console arrival hook. `idle` events hold the
 * event chain until `release()`, like a slow database write; crash state
 * events record the tail the incident would store.
 */
function setup() {
	const bus = new ServerBus();
	const arrival = createConsoleArrival(bus);
	let release: () => void = () => undefined;
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	const crashTails: string[][] = [];
	const handled: string[] = [];
	const hub = new TunnelHub({
		onDisconnect: () => undefined,
		onEvent: async (serverId, event) => {
			handled.push(event.event);
			if (event.event === "idle") {
				await gate;
			}
			if (event.event === "state" && event.state === "crashed") {
				crashTails.push(arrival.crashTail(serverId, event));
			}
		},
		onEventArrival: arrival.onEventArrival,
		onHello: () => Promise.resolve(CONFIG),
	});
	const received: string[][] = [];
	bus.subscribe(SERVER, (message: ServerSocketMessage) => {
		if (message.type === "console") {
			received.push(message.lines);
		}
	});
	const conn = hub.attach(SERVER, silentSocket, { usedNextToken: false });
	const send = (payload: AgentEvent) => {
		hub.handleMessage(conn, eventFrame(payload)).catch(() => undefined);
	};
	return {
		bus,
		conn,
		crashTails,
		handled,
		hello: () => hub.handleMessage(conn, HELLO),
		received,
		release,
		send,
	};
}

describe("console output skips the event chain", () => {
	test("a line reaches the browsers while an earlier event is still handled", async () => {
		const rig = setup();
		await rig.hello();
		rig.send({ event: "idle", idleSeconds: 60 });
		rig.send({ event: "console", lines: ["Steve joined the game"] });
		expect(rig.received).toEqual([["Steve joined the game"]]);
		// Let the chain start the idle handler; it stays held by the gate.
		await new Promise((resolve) => setImmediate(resolve));
		expect(rig.handled).toEqual(["idle"]);
		rig.release();
		await rig.conn.eventChain;
		// The chained handler still runs for the console event (version note).
		expect(rig.handled).toEqual(["idle", "console"]);
		expect(rig.bus.consoleTail(SERVER)).toEqual(["Steve joined the game"]);
	});

	test("lines keep their order", async () => {
		const rig = setup();
		await rig.hello();
		rig.send({ event: "console", lines: ["one", "two"] });
		rig.send({ event: "idle", idleSeconds: 60 });
		rig.send({ event: "console", lines: ["three"] });
		rig.release();
		await rig.conn.eventChain;
		expect(rig.received).toEqual([["one", "two"], ["three"]]);
	});

	test("events sent before the welcome wait for the hello", async () => {
		const rig = setup();
		rig.send({ event: "console", lines: ["buffered while offline"] });
		expect(rig.received).toEqual([]);
		await rig.hello();
		expect(rig.received).toEqual([["buffered while offline"]]);
	});

	test("a crash keeps the tail it had when it arrived", async () => {
		const rig = setup();
		await rig.hello();
		rig.send({ event: "console", lines: ["Exception in server tick loop"] });
		rig.send({ event: "idle", idleSeconds: 60 });
		rig.send({ event: "state", state: "crashed" });
		rig.send({ event: "console", lines: ["Starting minecraft server"] });
		rig.release();
		await rig.conn.eventChain;
		expect(rig.crashTails).toEqual([["Exception in server tick loop"]]);
		expect(rig.bus.consoleTail(SERVER)).toEqual([
			"Exception in server tick loop",
			"Starting minecraft server",
		]);
	});
});
