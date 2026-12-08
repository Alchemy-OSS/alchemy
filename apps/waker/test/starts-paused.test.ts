import { describe, expect, test } from "bun:test";

import {
	STARTS_PAUSED_CODE,
	STARTS_PAUSED_MESSAGE,
} from "@alchemy/shared/starts-paused";
import type { WakeRequest, WakerAssignment } from "@alchemy/shared/waker";
import { sleepReasonOf } from "../src/assignment";
import { concatBytes } from "../src/bytes";
import { ControlClient, ControlError } from "../src/control";
import {
	buildHandshake,
	buildLoginStart,
	javaPacket,
	MinecraftJavaSession,
	parseJavaPacket,
	readJavaString,
} from "../src/protocols/minecraft-java";
import { AssignmentRegistry } from "../src/registry";
import { ASLEEP_MOTD, disabledText } from "../src/texts";
import { Waker } from "../src/waker";

/**
 * The pause switch for starts (`SERVER_STARTS_PAUSED` on the control
 * plane) as a waker sees it: sleeping servers arrive as disabled, players
 * read the pause text, and no wake request is sent.
 */

const PAUSE_TEXT = "Starting new servers is paused for maintenance";

const asleep: WakerAssignment = {
	gameId: "minecraft-java",
	ip: "203.0.113.9",
	maxPlayers: 20,
	name: "Castle",
	ports: [{ port: 25_565, protocol: "tcp" }],
	serverId: "s1",
	state: "hibernated",
};
/** The same server as a paused control plane sends it. */
const held: WakerAssignment = { ...asleep, state: "disabled" };

const pausedBody = {
	error: { code: STARTS_PAUSED_CODE, message: STARTS_PAUSED_MESSAGE },
};

describe("what players read", () => {
	test("the pause text is the control plane's sentence", () => {
		expect(STARTS_PAUSED_MESSAGE).toBe(PAUSE_TEXT);
		expect(disabledText("starts_paused")).toBe(PAUSE_TEXT);
	});

	test("a disabled server without a reason of its own shows it only while paused", () => {
		expect(sleepReasonOf(held, true)).toBe("starts_paused");
		expect(sleepReasonOf(held, false)).toBeUndefined();
		expect(sleepReasonOf(held)).toBeUndefined();
		// The server's own reason wins; a server that wakes on join has none.
		expect(sleepReasonOf({ ...held, disabledReason: "billing" }, true)).toBe(
			"billing"
		);
		expect(sleepReasonOf(asleep, true)).toBeUndefined();
	});

	test("java: the disconnect and the MOTD carry the pause text", () => {
		const session = () =>
			new MinecraftJavaSession({
				disabledReason: "starts_paused",
				maxPlayers: 20,
				state: "disabled",
			});
		const login = session().push(
			concatBytes([
				buildHandshake("play.example.com", 25_565, 2),
				buildLoginStart("Steve"),
			])
		);
		const disconnect = parseJavaPacket(login.replies[0] as Uint8Array);
		expect(
			JSON.parse(readJavaString(disconnect?.payload as Uint8Array)).text
		).toBe(PAUSE_TEXT);
		const status = session().push(
			concatBytes([
				buildHandshake("play.example.com", 25_565, 1),
				javaPacket(0x00, new Uint8Array()),
			])
		);
		const motd = parseJavaPacket(status.replies[0] as Uint8Array);
		expect(
			JSON.parse(readJavaString(motd?.payload as Uint8Array)).description.text
		).toBe(`${ASLEEP_MOTD}\n${PAUSE_TEXT}`);
	});
});

describe("no wake request while paused", () => {
	const wakerWith = (options: {
		assignments: WakerAssignment[];
		startsPaused?: boolean;
		wake?: () => Promise<never>;
	}) => {
		const requests: WakeRequest[] = [];
		const events: string[] = [];
		let polls = 0;
		const registry = new AssignmentRegistry();
		const waker = new Waker({
			addresses: null,
			control: {
				assignments: () => {
					polls += 1;
					return Promise.resolve({
						assignments: options.assignments,
						pollIntervalSeconds: 15,
						...(options.startsPaused === undefined
							? {}
							: { startsPaused: options.startsPaused }),
					});
				},
				wake: (request) => {
					requests.push(request);
					return options.wake
						? options.wake()
						: Promise.resolve({ status: "queued" });
				},
			},
			listenPorts: [],
			onWake: (event) => events.push(event.status ?? "error"),
			registry,
		});
		return { events, polls: () => polls, registry, requests, waker };
	};

	test("a poll that says paused stops wake requests; one that says not resumes them", async () => {
		const world = wakerWith({ assignments: [held], startsPaused: true });
		await world.waker.refresh();
		world.waker.requestWake(held.ip, "minecraft_login");
		expect(world.requests).toEqual([]);
		expect(world.waker.stats.wakesSuppressed).toBe(1);
		await world.waker.stop();

		const open = wakerWith({ assignments: [asleep], startsPaused: false });
		await open.waker.refresh();
		open.waker.requestWake(asleep.ip, "minecraft_login");
		expect(open.requests).toHaveLength(1);
		await open.waker.stop();
	});

	test("an older control plane (no field) behaves as before", async () => {
		const world = wakerWith({ assignments: [asleep] });
		await world.waker.refresh();
		world.waker.requestWake(asleep.ip, "minecraft_login");
		expect(world.requests).toHaveLength(1);
		await world.waker.stop();
	});

	test("a wake refused with starts_paused stops further requests and polls again", async () => {
		const world = wakerWith({
			assignments: [asleep],
			startsPaused: false,
			wake: () =>
				Promise.reject(
					new ControlError("POST answered 503", 503, false, STARTS_PAUSED_CODE)
				),
		});
		// Started, so that it schedules its own polls (no listener: no ports).
		await world.waker.start();
		expect(world.polls()).toBe(1);
		world.waker.requestWake(asleep.ip, "minecraft_login");
		for (let i = 0; i < 100 && world.events.length === 0; i += 1) {
			await Promise.resolve();
		}
		expect(world.events).toEqual(["error"]);
		// Paused until a poll says otherwise: the next join sends nothing.
		world.waker.requestWake(asleep.ip, "minecraft_login");
		expect(world.requests).toHaveLength(1);
		expect(world.waker.stats.wakesSuppressed).toBe(1);
		// The poll it asked for runs at once (a timer of 0 ms).
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(world.polls()).toBe(2);
		await world.waker.stop();
	});
});

describe("control client", () => {
	const client = (respond: () => Response, waits: number[] = []) => {
		let calls = 0;
		return {
			calls: () => calls,
			client: new ControlClient({
				attempts: 3,
				baseUrl: "https://api.example.com",
				fetch: (() => {
					calls += 1;
					return Promise.resolve(respond());
				}) as unknown as typeof fetch,
				location: "fsn1",
				serverId: () => 1,
				sleep: (ms) => {
					waits.push(ms);
					return Promise.resolve();
				},
				token: "t".repeat(40),
			}),
		};
	};

	test("a 503 starts_paused answer to a wake is not retried and keeps its code", async () => {
		const waits: number[] = [];
		const paused = client(
			() => Response.json(pausedBody, { status: 503 }),
			waits
		);
		const error = await paused.client
			.wake({
				gameId: "minecraft-java",
				ip: asleep.ip,
				reason: "minecraft_login",
			})
			.then(
				() => null,
				(caught: unknown) => caught
			);
		expect(error).toBeInstanceOf(ControlError);
		expect(error).toMatchObject({
			code: "starts_paused",
			retryable: false,
			status: 503,
		});
		expect(paused.calls()).toBe(1);
		expect(waits).toEqual([]);
	});

	test("any other 503 is still retried and carries no code", async () => {
		const busy = client(() => new Response("busy", { status: 503 }));
		const error = await busy.client.assignments().then(
			() => null,
			(caught: unknown) => caught
		);
		expect(error).toMatchObject({ code: null, retryable: true, status: 503 });
		expect(busy.calls()).toBe(3);
	});

	test("the assignments answer keeps startsPaused", async () => {
		for (const startsPaused of [true, false]) {
			const { client: c } = client(() =>
				Response.json({
					assignments: [held],
					pollIntervalSeconds: 15,
					startsPaused,
				})
			);
			expect(await c.assignments()).toEqual({
				assignments: [held],
				pollIntervalSeconds: 15,
				startsPaused,
			});
		}
		const older = client(() =>
			Response.json({ assignments: [asleep], pollIntervalSeconds: 15 })
		);
		expect((await older.client.assignments()).startsPaused).toBeUndefined();
	});
});
