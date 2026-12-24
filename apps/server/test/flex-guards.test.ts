import { describe, expect, test } from "bun:test";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { GameServerFlex } from "@alchemy/db/models/game-server-flex";
import { GAME_LIST, GAMES, gameCountsPlayers } from "@alchemy/shared/games";

import {
	assertPlanChangePaid,
	runsWithoutPaying,
	startRefusal,
} from "../src/billing/unpaid-plan";
import { assertFlexGame } from "../src/flex/create";
import { FlexDnsDriver, type FlexDnsOptions } from "../src/flex/driver";
import {
	FLEX_UNPAID_START_REASON,
	idleClockOf,
	idleMinutesOf,
	newFlexLedger,
} from "../src/flex/ledger";
import { flexAssignment, wakeFailure } from "../src/flex/waker";
import { mayAutoHibernate } from "../src/lib/adopted";
import { ApiHttpError, paymentRequired } from "../src/lib/errors";
import { PaidHostRoutedDriver } from "../src/provisioner/drivers/paid-host-router";
import type {
	DriverContext,
	DriverResult,
	DriverServer,
	ProvisionDriver,
} from "../src/provisioner/drivers/types";
import type { JobQueue } from "../src/provisioner/queue";
import type { PaidHostPlacer } from "../src/services/paid-host-placement";
import { queueWake } from "../src/services/power";
import type { ServerStore } from "../src/services/server-store";

/**
 * Flex plans (issues #117, #49): what keeps a Flex server from running
 * without a paid hour (starts, wakes on join, plan changes, the paid host
 * router), its sleep by idle time, and its DNS names while it sleeps.
 */

const NOW = new Date("2026-12-21T12:00:00.000Z");
const HOUR = 3_600_000;
const SERVER_ID = "507f1f77bcf86cd799439011";

const ledger = (fields: Partial<GameServerFlex> = {}): GameServerFlex => ({
	...newFlexLedger("flex-8-eu", NOW),
	...fields,
});

const flexServer = (
	flex: GameServerFlex,
	fields: Record<string, unknown> = {}
) =>
	({
		_id: { toString: () => SERVER_ID },
		autoHibernate: { enabled: false, idleMinutes: 300 },
		billing: { flex, mode: "free" },
		desiredState: "hibernated",
		status: "hibernated",
		suspendedAt: null,
		...fields,
	}) as unknown as GameServerDoc;

describe("flex starts need a confirmed paid hour", () => {
	test("no paid hour, an hour over, or an unconfirmed one: refused", () => {
		// `startRefusal` reads the real clock.
		const paidUntil = new Date(Date.now() + HOUR);
		const unconfirmed = ledger({
			paidUntil,
			pending: {
				amountMc: 4000,
				before: { chargedMc: 0, hours: 0, month: "2026-12", paidUntil: null },
				id: "flex:x",
				start: NOW,
			},
		});
		for (const flex of [
			ledger(),
			ledger({ paidUntil: new Date(Date.now() - 1000) }),
			unconfirmed,
		]) {
			const refusal = startRefusal(flexServer(flex), "subscription");
			expect(refusal).toBe(FLEX_UNPAID_START_REASON);
		}
		const paid = ledger({ paidUntil });
		expect(startRefusal(flexServer(paid), "subscription")).toBeNull();
	});

	test("a Flex record is not 'free': it pays by the hour", () => {
		expect(runsWithoutPaying(flexServer(ledger()), "subscription")).toBe(false);
	});

	test("a Flex server keeps its size (its price follows it)", () => {
		for (const mode of ["subscription", "disabled"] as const) {
			expect(() => assertPlanChangePaid(flexServer(ledger()), mode)).toThrow(
				"A Flex server keeps its size"
			);
		}
	});
});

describe("flex wake on join", () => {
	const deps = (payFirstHour: () => Promise<void>) => {
		const updates: unknown[] = [];
		return {
			deps: {
				billing: { canRun: () => true },
				flex: { payFirstHour },
				queue: {} as JobQueue,
				store: {
					update: (...args: unknown[]) => {
						updates.push(args);
						return Promise.resolve(null);
					},
				} as unknown as ServerStore,
			},
			updates,
		};
	};

	test("a wake the credit cannot pay queues nothing", async () => {
		const { deps: wakeDeps, updates } = deps(() =>
			Promise.reject(paymentRequired("Not enough credit"))
		);
		const error = await queueWake(wakeDeps, flexServer(ledger()), null).catch(
			(caught: unknown) => caught
		);
		expect((error as ApiHttpError).status).toBe(402);
		expect(updates).toEqual([]);
	});

	test("the waker hears a billing refusal; other failures carry no reason", () => {
		const empty = new ApiHttpError(402, "credits_empty", "No credit");
		expect(wakeFailure(empty)).toEqual({
			message: "No credit",
			reason: "billing",
			status: "rejected",
		});
		expect(wakeFailure(new Error("boom")).reason).toBeUndefined();
	});

	test("a sleeping Flex server is assigned by its names", () => {
		const names = ["mc.example.test", "slug.example.test"];
		expect(
			flexAssignment(flexServer(ledger({ wakeHostnames: names })))
		).toEqual({ hostnames: names });
		expect(flexAssignment(flexServer(ledger()))).toEqual({});
		expect(
			flexAssignment({ billing: null } as unknown as GameServerDoc)
		).toEqual({});
	});
});

describe("flex sleep by idle time", () => {
	test("a Flex server always sleeps when empty, within the Flex minutes", () => {
		const server = flexServer(ledger());
		expect(mayAutoHibernate(server, false)).toBe(true);
		expect(idleMinutesOf(server)).toBe(120);
		expect(
			idleMinutesOf({
				...server,
				autoHibernate: { enabled: true, idleMinutes: 1 },
			})
		).toBe(5);
	});

	test("a game that cannot tell when it is empty is not sold as Flex", () => {
		expect(() => assertFlexGame(GAMES["minecraft-java"])).not.toThrow();
		expect(() => assertFlexGame(GAMES.palworld)).toThrow(
			"does not report how many players are online"
		);
		for (const game of GAME_LIST) {
			const check = expect(() => assertFlexGame(game));
			if (gameCountsPlayers(game)) {
				check.not.toThrow();
			} else {
				check.toThrow(ApiHttpError);
			}
		}
	});

	test("it sleeps by its paid hours, other servers by their VM's", () => {
		const paidUntil = new Date(NOW.getTime() + 30 * 60_000);
		expect(idleClockOf(flexServer(ledger({ paidUntil })))?.getTime()).toBe(
			paidUntil.getTime() - HOUR
		);
		const vmCreatedAt = new Date("2026-12-01T00:00:00.000Z");
		expect(idleClockOf({ vmCreatedAt })).toBe(vmCreatedAt);
	});
});

const driverServer = (fields: Record<string, unknown> = {}) =>
	({
		_id: { toString: () => SERVER_ID },
		autoWake: { enabled: true },
		billing: { flex: ledger(), mode: "free" },
		gameId: "minecraft-java",
		host: { location: "nbg1", provider: "hetzner-cloud" },
		ipv4: "198.51.100.7",
		location: "nbg1",
		slug: "flexy",
		subdomain: null,
		...fields,
	}) as unknown as DriverServer;

function context(
	server: DriverServer,
	action: DriverContext["action"],
	log: string[] = []
): DriverContext {
	return {
		action,
		agentToken: "token",
		log: (line) => log.push(line),
		scope: null,
		server,
		signal: new AbortController().signal,
		updateServer: () => Promise.resolve(),
		waitForAgent: () => Promise.resolve(true),
	} as DriverContext;
}

function fakeDriver(name: ProvisionDriver["name"], result: DriverResult = {}) {
	const runs: string[] = [];
	const driver: ProvisionDriver = {
		name,
		run: (ctx) => {
			runs.push(ctx.action);
			return Promise.resolve(result);
		},
	};
	return { driver, runs };
}

describe("flex servers stay on their paid host", () => {
	const placer = {
		place: () => {
			throw new Error("a Flex server is never placed again");
		},
	} as unknown as PaidHostPlacer;

	test("the first deploy is not placed again", async () => {
		const platform = fakeDriver("azure");
		const hetzner = fakeDriver("hetzner");
		const router = new PaidHostRoutedDriver(
			platform.driver,
			{ "hetzner-cloud": hetzner.driver },
			placer
		);
		await router.run(context(driverServer(), "deploy"));
		expect(hetzner.runs).toEqual(["deploy"]);
		expect(platform.runs).toEqual([]);
	});

	test("never on the platform's cloud: no host, or its host not configured", async () => {
		const platform = fakeDriver("azure");
		const router = new PaidHostRoutedDriver(platform.driver, {}, placer);
		await expect(router.run(context(driverServer(), "deploy"))).rejects.toThrow(
			"no hetzner-cloud configuration"
		);
		await expect(
			router.run(context(driverServer({ host: null }), "deploy"))
		).rejects.toThrow("A Flex server runs only on its paid host");
		expect(platform.runs).toEqual([]);
	});
});

describe("flex DNS: the names follow the server to the waker and back", () => {
	function world(waker: Awaited<ReturnType<FlexDnsOptions["waker"]>>) {
		const applied: string[] = [];
		const flags: unknown[] = [];
		let fail = false;
		const options: FlexDnsOptions = {
			dns: {
				apply: (target, addresses) => {
					if (fail) {
						return Promise.reject(new Error("DNS API down"));
					}
					applied.push(`${target.slug}->${addresses.ipv4}`);
					return Promise.resolve(`${target.slug}.play.example.test`);
				},
				remove: () => {
					applied.push("removed");
					return Promise.resolve();
				},
			},
			flag: (_id, value) => {
				flags.push(value);
				return Promise.resolve();
			},
			waker: () => Promise.resolve(waker),
		};
		const setFail = (value: boolean) => {
			fail = value;
		};
		return { applied, flags, options, setFail };
	}

	test("asleep the names point at the waker, which the server is routed to", async () => {
		const { applied, flags, options } = world({
			ip: "203.0.113.9",
			serverId: "w1",
		});
		const inner = fakeDriver("hetzner");
		const result = await new FlexDnsDriver(inner.driver, options).run(
			context(driverServer(), "hibernate")
		);
		expect(applied).toEqual(["flexy->203.0.113.9"]);
		expect(flags).toEqual([{ wakeHostnames: ["flexy.play.example.test"] }]);
		expect(result.wakerServerId).toBe("w1");
	});

	test("awake they point at the machine; deleted they are removed", async () => {
		const { applied, flags, options } = world(null);
		const inner = fakeDriver("hetzner", { ipv4: "198.51.100.8" });
		const driver = new FlexDnsDriver(inner.driver, options);
		const woken = await driver.run(context(driverServer(), "wake"));
		expect(woken.hostname).toBe("flexy.play.example.test");
		await driver.run(context(driverServer(), "destroy"));
		expect(applied).toEqual(["flexy->198.51.100.8", "removed"]);
		expect(flags).toEqual([{ wakeHostnames: null }]);
	});

	test("no waker, or a game that cannot wake by name: no wake by name", async () => {
		const { flags, options } = world({ ip: "203.0.113.9", serverId: "w1" });
		const inner = fakeDriver("hetzner");
		const result = await new FlexDnsDriver(inner.driver, options).run(
			context(driverServer({ gameId: "minecraft-bedrock" }), "hibernate")
		);
		expect(result.wakerServerId).toBeNull();
		expect(flags).toEqual([{ wakeHostnames: null }]);
	});

	test("a DNS failure never fails the job", async () => {
		const { options, setFail } = world(null);
		setFail(true);
		const log: string[] = [];
		const inner = fakeDriver("hetzner", { ipv4: "198.51.100.8" });
		const result = await new FlexDnsDriver(inner.driver, options).run(
			context(driverServer(), "wake", log)
		);
		expect(result).toEqual({ ipv4: "198.51.100.8" });
		expect(log.join("\n")).toContain("stays reachable by its IP");
	});

	test("other servers pass straight through", async () => {
		const { applied, options } = world(null);
		const inner = fakeDriver("hetzner", { ipv4: "198.51.100.8" });
		await new FlexDnsDriver(inner.driver, options).run(
			context(driverServer({ billing: { mode: "subscription" } }), "wake")
		);
		expect(applied).toEqual([]);
		expect(inner.runs).toEqual(["wake"]);
	});
});
