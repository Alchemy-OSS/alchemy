import { describe, expect, test } from "bun:test";
import {
	type AutoscaleClient,
	type AutoscalePolicy,
	Autoscaler,
	decideScale,
	defaultLoad,
	type GameServer,
	type LoadSample,
	type PlanId,
	type Stats,
} from "../src/index";

const MINUTE = 60_000;
const POLICY: AutoscalePolicy = { plans: ["spark", "ember", "blaze"] };

/** One sample a minute, oldest first, ending at `now`. */
function samples(
	now: number,
	loads: number[],
	playersOnline: number | null = 0
): LoadSample[] {
	return loads.map((load, i) => ({
		at: now - (loads.length - 1 - i) * MINUTE,
		load,
		playersOnline,
	}));
}

const NOW = 10_000 * MINUTE;

describe("decideScale", () => {
	test("moves up after sustained high load", () => {
		const decision = decideScale({
			currentPlan: "spark",
			now: NOW,
			policy: POLICY,
			samples: samples(NOW, new Array(11).fill(0.9)),
		});
		expect(decision).toMatchObject({ action: "up", target: "ember" });
	});

	test("ignores a short spike", () => {
		const decision = decideScale({
			currentPlan: "spark",
			now: NOW,
			policy: POLICY,
			samples: samples(NOW, [0.2, 0.2, 0.2, 0.2, 0.2, 0.2, 0.95, 0.95, 0.95]),
		});
		expect(decision.action).toBe("none");
	});

	test("one dip resets the high-load clock", () => {
		const loads = new Array(11).fill(0.9);
		loads[8] = 0.5;
		const decision = decideScale({
			currentPlan: "spark",
			now: NOW,
			policy: POLICY,
			samples: samples(NOW, loads),
		});
		expect(decision.action).toBe("none");
	});

	test("moves down only after a long quiet period", () => {
		const base = { currentPlan: "ember" as PlanId, now: NOW, policy: POLICY };
		expect(
			decideScale({ ...base, samples: samples(NOW, new Array(30).fill(0.1)) })
				.action
		).toBe("none");
		expect(
			decideScale({ ...base, samples: samples(NOW, new Array(61).fill(0.1)) })
		).toMatchObject({ action: "down", target: "spark" });
	});

	test("stays put at the ends of the ladder", () => {
		expect(
			decideScale({
				currentPlan: "blaze",
				now: NOW,
				policy: POLICY,
				samples: samples(NOW, new Array(11).fill(1)),
			}).action
		).toBe("none");
		expect(
			decideScale({
				currentPlan: "spark",
				now: NOW,
				policy: POLICY,
				samples: samples(NOW, new Array(61).fill(0)),
			}).action
		).toBe("none");
	});

	test("waits while players are online, unless told otherwise", () => {
		const input = {
			currentPlan: "spark" as PlanId,
			now: NOW,
			samples: samples(NOW, new Array(11).fill(0.9), 7),
		};
		expect(decideScale({ ...input, policy: POLICY })).toMatchObject({
			action: "wait",
			target: "ember",
		});
		expect(
			decideScale({ ...input, policy: { ...POLICY, applyWhen: "always" } })
		).toMatchObject({ action: "up", target: "ember" });
	});

	test("an unknown player count is not treated as an empty server", () => {
		const decision = decideScale({
			currentPlan: "spark",
			now: NOW,
			policy: POLICY,
			samples: samples(NOW, new Array(11).fill(0.9), null),
		});
		expect(decision.action).toBe("wait");
	});

	test("respects the cooldown after a change", () => {
		const input = {
			currentPlan: "ember" as PlanId,
			now: NOW,
			policy: POLICY,
			samples: samples(NOW, new Array(11).fill(0.9)),
		};
		expect(
			decideScale({ ...input, lastChangeAt: NOW - 5 * MINUTE }).action
		).toBe("wait");
		expect(
			decideScale({ ...input, lastChangeAt: NOW - 31 * MINUTE }).action
		).toBe("up");
	});

	test("does nothing for a plan outside the ladder", () => {
		const decision = decideScale({
			currentPlan: "colossus",
			now: NOW,
			policy: POLICY,
			samples: samples(NOW, new Array(11).fill(0.9)),
		});
		expect(decision.action).toBe("none");
	});
});

function stats(overrides: Partial<Stats> = {}): Stats {
	return {
		cpuPercent: 10,
		diskTotalBytes: 100,
		diskUsedBytes: 10,
		memoryBytes: 90,
		memoryLimitBytes: 100,
		netRxBytes: 0,
		netTxBytes: 0,
		players: { max: 20, online: 0 },
		timestamp: 0,
		uptimeSeconds: 0,
		...overrides,
	};
}

test("defaultLoad is the larger of memory and player slots in use", () => {
	expect(defaultLoad(stats())).toBe(0.9);
	expect(
		defaultLoad(stats({ memoryBytes: 10, players: { max: 20, online: 19 } }))
	).toBe(0.95);
	expect(defaultLoad(stats({ memoryBytes: 10, players: null }))).toBe(0.1);
});

/** A fake server whose status, plan and stats the test controls. */
function fakeClient(state: {
	pendingPlanId?: PlanId | null;
	planId: PlanId;
	stats: Stats | null;
	status: string;
}) {
	const changes: PlanId[] = [];
	const client: AutoscaleClient = {
		servers: {
			changePlan: (_id, planId) => {
				changes.push(planId);
				state.planId = planId;
				return Promise.resolve({});
			},
			get: () =>
				Promise.resolve({
					id: "s1",
					pendingPlanId: state.pendingPlanId ?? null,
					planId: state.planId,
					status: state.status,
				} as GameServer),
			stats: () => Promise.resolve({ stats: state.stats }),
		},
	};
	return { changes, client };
}

describe("Autoscaler", () => {
	test("changes the plan once the load has held, then cools down", async () => {
		const state = {
			planId: "spark" as PlanId,
			stats: stats(),
			status: "active",
		};
		const { changes, client } = fakeClient(state);
		let now = NOW;
		const scaler = new Autoscaler(client, "s1", POLICY, { now: () => now });
		for (let minute = 0; minute < 10; minute += 1) {
			expect((await scaler.tick()).action).toBe("none");
			now += MINUTE;
		}
		expect(await scaler.tick()).toMatchObject({
			action: "up",
			target: "ember",
		});
		expect(changes).toEqual(["ember"]);
		// Still loaded on the new plan: the next step waits for the cooldown.
		for (let minute = 0; minute < 12; minute += 1) {
			now += MINUTE;
			await scaler.tick();
		}
		expect(changes).toEqual(["ember"]);
		expect((await scaler.tick()).action).toBe("wait");
	});

	test("dry run reports but changes nothing", async () => {
		const state = {
			planId: "spark" as PlanId,
			stats: stats(),
			status: "active",
		};
		const { changes, client } = fakeClient(state);
		let now = NOW;
		const seen: string[] = [];
		const scaler = new Autoscaler(client, "s1", POLICY, {
			dryRun: true,
			now: () => now,
			onDecision: (decision) => seen.push(decision.action),
		});
		for (let minute = 0; minute <= 10; minute += 1) {
			await scaler.tick();
			now += MINUTE;
		}
		expect(seen.at(-1)).toBe("up");
		expect(changes).toEqual([]);
	});

	test("a sleeping server is left alone and its sleep is not low load", async () => {
		const state = {
			planId: "ember" as PlanId,
			stats: stats({ memoryBytes: 5 }),
			status: "active",
		};
		const { changes, client } = fakeClient(state);
		let now = NOW;
		const scaler = new Autoscaler(client, "s1", POLICY, { now: () => now });
		for (let minute = 0; minute < 50; minute += 1) {
			await scaler.tick();
			now += MINUTE;
		}
		state.status = "hibernated";
		now += 600 * MINUTE;
		expect((await scaler.tick()).reason).toContain("hibernated");
		state.status = "active";
		now += MINUTE;
		expect((await scaler.tick()).action).toBe("none");
		expect(changes).toEqual([]);
	});

	test("waits while a plan change is already in progress", async () => {
		const state = {
			pendingPlanId: "ember" as PlanId,
			planId: "spark" as PlanId,
			stats: stats(),
			status: "active",
		};
		const { client } = fakeClient(state);
		const scaler = new Autoscaler(client, "s1", POLICY);
		expect((await scaler.tick()).reason).toContain("in progress");
	});

	test("needs at least two plans", () => {
		const { client } = fakeClient({
			planId: "spark",
			stats: null,
			status: "active",
		});
		expect(() => new Autoscaler(client, "s1", { plans: ["spark"] })).toThrow(
			RangeError
		);
	});
});
