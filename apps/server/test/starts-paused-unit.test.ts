import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import {
	isStartsPausedError as isStartsPausedBody,
	STARTS_PAUSED_CODE,
	STARTS_PAUSED_MESSAGE,
	STARTS_PAUSED_STATUS,
} from "@alchemy/shared/starts-paused";
import { Types } from "mongoose";

import { loadConfig } from "../src/config";
import { ApiHttpError } from "../src/lib/errors";
import {
	assertRestartAllowed,
	assertStartsAllowed,
	callAgentRpc,
	gameIsUp,
	isStartsPausedError,
	RESTART_RPC_METHODS,
	START_RPC_METHODS,
	startRpcKind,
	startsPausedError,
} from "../src/lib/starts-paused";
import { orderClaimCandidates } from "../src/provisioner/claim-scan";
import { LocalDriver } from "../src/provisioner/drivers/local";
import type { DriverServer } from "../src/provisioner/drivers/types";
import {
	heldWhileStartsPaused,
	startsGame,
} from "../src/provisioner/lifecycle";
import { JobQueue } from "../src/provisioner/queue";
import { catalogFeatures } from "../src/routes/catalog";
import { toAssignment } from "../src/routes/waker";
import { staticIpChangeRestarts } from "../src/services/network";
import { assertPlanRestartAllowed } from "../src/services/plan-change";
import { testConfig } from "./helpers/app";
import { REFUSED_BODY } from "./helpers/starts-paused-world";

/**
 * B3 of the pause switch for starts, without a database: the switch
 * itself, the one guard, the rules of the two choke points, what clients
 * are told, and the local driver stopping a leftover agent.
 */

const ON = { startsPaused: true };
const OFF = { startsPaused: false };

/** What `fn` throws, which must be the 503 `starts_paused`. */
function refused(fn: () => unknown): void {
	let caught: unknown = null;
	try {
		fn();
	} catch (error) {
		caught = error;
	}
	expect(caught).toBeInstanceOf(ApiHttpError);
	expect(caught).toMatchObject({
		code: "starts_paused",
		message: "Starting new servers is paused for maintenance",
		status: 503,
	});
}

describe("SERVER_STARTS_PAUSED (config)", () => {
	const env = (overrides: Record<string, unknown>) =>
		({
			BETTER_AUTH_SECRET: "s".repeat(32),
			BETTER_AUTH_URL: "https://api.example.com",
			BILLING_MODE: "disabled",
			CORS_ORIGIN: "https://app.example.com",
			DATABASE_URL: "mongodb://localhost/test",
			MAX_SERVERS_PER_USER: 5,
			NODE_ENV: "test",
			...overrides,
		}) as never;

	test("is off when it is not set", () => {
		expect(loadConfig(env({})).startsPaused).toBe(false);
		expect(testConfig().startsPaused).toBe(false);
	});

	test('turns on only for exactly "1"', () => {
		for (const value of [1, "1", " 1 "]) {
			expect(
				loadConfig(env({ SERVER_STARTS_PAUSED: value })).startsPaused
			).toBe(true);
		}
		for (const value of [0, "0", "", "true", "yes", "on", "TRUE", 2, "11"]) {
			expect(
				loadConfig(env({ SERVER_STARTS_PAUSED: value })).startsPaused
			).toBe(false);
		}
	});
});

describe("the contract of a refused start", () => {
	test("503, starts_paused and the exact sentence, in one place", () => {
		expect(STARTS_PAUSED_STATUS).toBe(503);
		expect(STARTS_PAUSED_CODE).toBe(REFUSED_BODY.error.code);
		expect(STARTS_PAUSED_MESSAGE).toBe(REFUSED_BODY.error.message);
		const error = startsPausedError();
		expect(error.status).toBe(503);
		expect(error.code).toBe("starts_paused");
		expect(error.message).toBe(
			"Starting new servers is paused for maintenance"
		);
	});

	test("only that error is recognized", () => {
		expect(isStartsPausedError(startsPausedError())).toBe(true);
		expect(isStartsPausedError(new ApiHttpError(503, "unavailable", "x"))).toBe(
			false
		);
		expect(isStartsPausedError(new Error(STARTS_PAUSED_MESSAGE))).toBe(false);
		expect(isStartsPausedBody(REFUSED_BODY)).toBe(true);
		for (const body of [
			null,
			"starts_paused",
			{},
			{ error: null },
			{ error: { code: "conflict" } },
		]) {
			expect(isStartsPausedBody(body)).toBe(false);
		}
	});
});

describe("the guard", () => {
	test("assertStartsAllowed refuses while on; off and absent pass", () => {
		refused(() => assertStartsAllowed(ON));
		expect(() => assertStartsAllowed(OFF)).not.toThrow();
		expect(() => assertStartsAllowed({})).not.toThrow();
	});

	test("the queue and the config carry the same switch", () => {
		refused(() => assertStartsAllowed(new JobQueue({ startsPaused: true })));
		refused(() => assertStartsAllowed(testConfig({ startsPaused: true })));
		expect(() => assertStartsAllowed(new JobQueue())).not.toThrow();
		expect(() => assertStartsAllowed(testConfig())).not.toThrow();
	});

	test("assertRestartAllowed refuses only a game that is up", () => {
		for (const state of [
			"running",
			"starting",
			"stopping",
			"installing",
		] as const) {
			expect(gameIsUp(state)).toBe(true);
			refused(() => assertRestartAllowed(ON, state));
			expect(() => assertRestartAllowed(OFF, state)).not.toThrow();
		}
		for (const state of ["stopped", "crashed", null, undefined] as const) {
			expect(gameIsUp(state)).toBe(false);
			expect(() => assertRestartAllowed(ON, state)).not.toThrow();
		}
	});

	test("a plan change is refused unless the server is asleep", () => {
		for (const status of [
			"active",
			"unreachable",
			"waking",
			"installing",
		] as const) {
			refused(() => assertPlanRestartAllowed(ON, { status }));
			expect(() => assertPlanRestartAllowed(OFF, { status })).not.toThrow();
		}
		expect(() =>
			assertPlanRestartAllowed(ON, { status: "hibernated" })
		).not.toThrow();
	});

	test("a Static IP change restarts only a server that is up and meant to run", () => {
		expect(
			staticIpChangeRestarts({ desiredState: "running", status: "active" })
		).toBe(true);
		expect(
			staticIpChangeRestarts({
				desiredState: "hibernated",
				status: "hibernated",
			})
		).toBe(false);
		expect(
			staticIpChangeRestarts({ desiredState: "hibernated", status: "active" })
		).toBe(false);
	});
});

describe("the tunnel choke point (callAgentRpc)", () => {
	const agent = (state: string) => {
		const sent: string[] = [];
		return {
			rpc: {
				call: (method: string) => {
					sent.push(method);
					return Promise.resolve(
						method === "status.get" ? { state } : { ok: true }
					);
				},
			} as never,
			sent,
		};
	};
	const rejection = (promise: Promise<unknown>) =>
		promise.then(
			() => null,
			(error: unknown) => error
		);

	test("which RPCs start a game", () => {
		expect([...START_RPC_METHODS].sort()).toEqual([
			"game.reinstall",
			"power.restart",
			"power.start",
		]);
		expect([...RESTART_RPC_METHODS].sort()).toEqual([
			"backup.restore",
			"config.apply",
		]);
		for (const method of START_RPC_METHODS) {
			expect(startRpcKind(method, {})).toBe("start");
		}
		expect(startRpcKind("backup.restore", { id: "b" })).toBe("restart");
		expect(startRpcKind("config.apply", { restart: true })).toBe("restart");
		expect(startRpcKind("config.apply", { restart: false })).toBeNull();
		expect(startRpcKind("config.apply", {})).toBeNull();
		for (const method of [
			"power.stop",
			"power.kill",
			"fs.list",
			"backup.create",
			"status.get",
			"console.command",
		] as const) {
			expect(startRpcKind(method, {})).toBeNull();
		}
	});

	test("paused: a start RPC is refused and nothing is sent", async () => {
		for (const method of START_RPC_METHODS) {
			const { rpc, sent } = agent("stopped");
			const error = await rejection(callAgentRpc(ON, rpc, method, {} as never));
			expect(isStartsPausedError(error)).toBe(true);
			expect(sent).toEqual([]);
		}
	});

	test("paused: a restart RPC is sent only to a game that is down", async () => {
		const up = agent("running");
		const error = await rejection(
			callAgentRpc(ON, up.rpc, "backup.restore", { id: "b" } as never)
		);
		expect(isStartsPausedError(error)).toBe(true);
		expect(up.sent).toEqual(["status.get"]);
		const down = agent("stopped");
		await callAgentRpc(ON, down.rpc, "backup.restore", { id: "b" } as never);
		expect(down.sent).toEqual(["status.get", "backup.restore"]);
	});

	test("paused: everything else goes straight through", async () => {
		const { rpc, sent } = agent("running");
		await callAgentRpc(ON, rpc, "power.stop", {});
		await callAgentRpc(ON, rpc, "power.kill", {});
		await callAgentRpc(ON, rpc, "fs.list", { path: "" });
		expect(sent).toEqual(["power.stop", "power.kill", "fs.list"]);
	});

	test("switch off: start and restart RPCs are sent without a question", async () => {
		const { rpc, sent } = agent("running");
		await callAgentRpc(OFF, rpc, "power.start", {});
		await callAgentRpc(OFF, rpc, "power.restart", {});
		await callAgentRpc(OFF, rpc, "backup.restore", { id: "b" } as never);
		expect(sent).toEqual(["power.start", "power.restart", "backup.restore"]);
	});
});

describe("the queue choke point (rules)", () => {
	test("which jobs start a game", () => {
		for (const action of ["deploy", "wake", "redeploy"] as const) {
			expect(startsGame({ action })).toBe(true);
			expect(heldWhileStartsPaused({ action }, null)).toBe(true);
		}
		expect(startsGame({ action: "redeploy", scope: "network" })).toBe(false);
		for (const action of ["hibernate", "destroy"] as const) {
			expect(startsGame({ action })).toBe(false);
			expect(heldWhileStartsPaused({ action }, null)).toBe(false);
		}
	});

	test("a hibernate is held only with a start right behind it", () => {
		const hibernate = { action: "hibernate" } as const;
		expect(heldWhileStartsPaused(hibernate, { action: "wake" })).toBe(true);
		expect(heldWhileStartsPaused(hibernate, { action: "destroy" })).toBe(false);
		expect(
			heldWhileStartsPaused(hibernate, { action: "redeploy", scope: "network" })
		).toBe(false);
		expect(
			heldWhileStartsPaused({ action: "destroy" }, { action: "wake" })
		).toBe(false);
	});

	test("orderClaimCandidates leaves held heads out only while paused", () => {
		const now = new Date("2026-12-08T00:00:00.000Z");
		const [a, b, c] = [
			new Types.ObjectId(),
			new Types.ObjectId(),
			new Types.ObjectId(),
		];
		/** Queued one millisecond apart, in the order given. */
		const job = (
			age: number,
			serverId: Types.ObjectId,
			action: string,
			scope: "network" | null = null
		) =>
			({
				_id: new Types.ObjectId(),
				action,
				createdAt: new Date(now.getTime() - 60_000 + age),
				priority: 0,
				runAfter: new Date(0),
				scope,
				serverId,
			}) as never;
		const candidates = [
			job(0, a, "wake"),
			job(1, b, "hibernate"),
			job(2, b, "wake"),
			job(3, c, "redeploy", "network"),
			job(4, a, "hibernate"),
		];
		const order = (hold: boolean) =>
			orderClaimCandidates(candidates, now, null, hold).map(
				(candidate) => candidate.action
			);
		expect(order(false)).toEqual(["wake", "hibernate", "redeploy"]);
		// a: held wake (the hibernate behind it waits); b: restart pair held.
		expect(order(true)).toEqual(["redeploy"]);
	});
});

describe("what clients are told", () => {
	test("the catalog carries the switch", () => {
		expect(catalogFeatures(testConfig()).startsPaused).toBe(false);
		expect(
			catalogFeatures(testConfig({ startsPaused: true })).startsPaused
		).toBe(true);
	});

	test("a waker gets an asleep server as disabled while paused", () => {
		const billing = { canRun: () => true };
		const server = (fields: Record<string, unknown>) =>
			({
				_id: new Types.ObjectId(),
				autoWake: { enabled: true },
				gameId: "minecraft-java",
				ipv4: "5.6.7.8",
				name: "Castle",
				status: "hibernated",
				...fields,
			}) as unknown as GameServerDoc;
		expect(toAssignment(server({}), billing)?.state).toBe("hibernated");
		expect(toAssignment(server({}), billing, false)?.state).toBe("hibernated");
		const paused = toAssignment(server({}), billing, true);
		expect(paused?.state).toBe("disabled");
		expect(paused?.disabledReason).toBeUndefined();
		// A server that is waking, or disabled for its own reason, is unchanged.
		expect(
			toAssignment(server({ status: "waking" }), billing, true)?.state
		).toBe("waking");
		const off = toAssignment(
			server({ autoWake: { enabled: false } }),
			billing,
			true
		);
		expect(off).toMatchObject({
			disabledReason: "auto_wake_off",
			state: "disabled",
		});
	});
});

describe("local driver halt (boot while paused)", () => {
	test("stops the agent a previous API process left behind", async () => {
		const repoRoot = await mkdtemp(join(tmpdir(), "starts-paused-halt-"));
		const leftover = Bun.spawn(
			[process.execPath, "-e", "setInterval(() => {}, 1000)"],
			{ stderr: "ignore", stdin: "ignore", stdout: "ignore" }
		);
		try {
			const driver = new LocalDriver({
				controlPlaneUrl: "http://localhost:3000",
				repoRoot,
			});
			const server = {
				_id: { toString: () => "507f1f77bcf86cd799439011" },
				slug: "mc-left",
			} as unknown as DriverServer;
			const { state } = driver.dirs(server.slug);
			await mkdir(state, { recursive: true });
			await writeFile(join(state, "agent.pid"), String(leftover.pid));
			expect(leftover.exitCode).toBeNull();
			await driver.halt(server);
			await leftover.exited;
			// Ended by the halt's signal: Linux reports it as signalCode
			// (SIGTERM) with a null exitCode, Windows as an exit code.
			expect(leftover.signalCode ?? leftover.exitCode).not.toBeNull();
			// Nothing left to stop: a second halt is a no-op.
			await driver.halt(server);
		} finally {
			leftover.kill();
			await rm(repoRoot, { force: true, recursive: true });
		}
	}, 30_000);
});
