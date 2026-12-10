import { describe, expect, test } from "bun:test";

import type { GameServerDto } from "@alchemy/shared/api";

import { availableActions } from "@/components/server-power-actions";

import {
	bulkActionCounts,
	bulkSummary,
	bulkTargets,
	confirmCopy,
	needsConfirm,
	resolveRowAction,
	runBulk,
} from "./dashboard-bulk";
import { FLEET, ids, server } from "./dashboard-test-fleet";

describe("bulk power actions", () => {
	const byId = new Map(FLEET.map((entry) => [entry.id, entry]));
	const pick = (...wanted: string[]) =>
		wanted.map((id) => byId.get(id) as GameServerDto);

	test("an action only goes to the servers it applies to", () => {
		const selection = pick("smp10", "smp2", "cs", "tf", "new");
		const stop = bulkTargets(selection, "stop", availableActions);
		expect(ids(stop.targets)).toEqual(["smp10", "smp2"]);
		expect(ids(stop.skipped)).toEqual(["cs", "tf", "new"]);
		expect(
			ids(bulkTargets(selection, "start", availableActions).targets)
		).toEqual(["cs"]);
		expect(
			ids(bulkTargets(selection, "wake", availableActions).targets)
		).toEqual(["tf"]);
	});

	test("the buttons show how many servers each action reaches", () => {
		expect(bulkActionCounts(FLEET, availableActions)).toEqual({
			restart: 2,
			// Sleep is added by the dashboard (`withSleep`), not by availableActions.
			sleep: 0,
			// Stopped and crashed can start; "starting" can only be stopped.
			start: 2,
			stop: 3,
			wake: 1,
		});
	});

	test("a member without the power permission is never a target", () => {
		const shared = server({
			access: { permissions: ["console.read"], role: "member" },
			id: "shared",
		});
		expect(availableActions(shared)).toEqual([]);
		expect(
			bulkTargets([shared, ...pick("smp2")], "stop", availableActions).targets
		).toHaveLength(1);
	});

	test("S from the keyboard starts or wakes", () => {
		expect(resolveRowAction("start", ["start"])).toBe("start");
		expect(resolveRowAction("start", ["wake"])).toBe("wake");
		expect(resolveRowAction("start", ["restart", "stop"])).toBeNull();
		expect(resolveRowAction("stop", ["restart", "stop"])).toBe("stop");
		expect(resolveRowAction("restart", ["start"])).toBeNull();
	});

	test("asks before stopping or restarting several, or one with players", () => {
		expect(needsConfirm("stop", 2, 0)).toBe(true);
		expect(needsConfirm("restart", 1, 4)).toBe(true);
		expect(needsConfirm("restart", 1, 0)).toBe(false);
		expect(needsConfirm("start", 9, 0)).toBe(false);
		expect(needsConfirm("wake", 9, 0)).toBe(false);
	});

	test("the question names the server or the count, and the players", () => {
		expect(confirmCopy("stop", [{ name: "Castle" }], 2)).toEqual({
			confirmLabel: "Stop",
			description: "2 players are online and will be disconnected.",
			title: "Stop Castle?",
		});
		const many = confirmCopy(
			"restart",
			[{ name: "a" }, { name: "b" }, { name: "c" }],
			0,
			2
		);
		expect(many.title).toBe("Restart 3 servers?");
		expect(many.confirmLabel).toBe("Restart 3");
		expect(many.description).toBe(
			"Players cannot join while they restart. 2 selected servers cannot restart right now and will be left alone."
		);
		expect(confirmCopy("restart", [{ name: "a" }], 1).description).toBe(
			"1 player is online and will be disconnected while it restarts."
		);
	});

	test("runs a few at a time and one failure does not stop the rest", async () => {
		const targets = pick("smp10", "smp2", "cs", "tf", "tfcrash", "boot");
		let active = 0;
		let peak = 0;
		const progress: number[] = [];
		const outcome = await runBulk(
			targets,
			async (entry) => {
				active += 1;
				peak = Math.max(peak, active);
				await new Promise((resolve) => setTimeout(resolve, 1));
				active -= 1;
				if (entry.id === "cs") {
					throw new Error("Agent offline");
				}
			},
			{
				concurrency: 2,
				onProgress: (done) => progress.push(done),
			}
		);
		expect(peak).toBe(2);
		expect(progress).toEqual([1, 2, 3, 4, 5, 6]);
		expect(ids(outcome.ok)).toEqual(["smp10", "smp2", "tf", "tfcrash", "boot"]);
		expect(outcome.failed).toEqual([
			{ error: "Agent offline", server: byId.get("cs") as GameServerDto },
		]);
	});

	test("no targets is an empty result, not a hang", async () => {
		expect(await runBulk([], () => Promise.resolve())).toEqual({
			failed: [],
			ok: [],
		});
	});

	test("odd errors still get words", async () => {
		const outcome = await runBulk([{ name: "a" }], () =>
			Promise.reject("nope")
		);
		expect(outcome.failed[0]?.error).toBe("Something went wrong");
		const custom = await runBulk(
			[{ name: "a" }],
			() => Promise.reject("nope"),
			{
				describeError: () => "Try again",
			}
		);
		expect(custom.failed[0]?.error).toBe("Try again");
	});

	test("the result fits in one line", () => {
		const named = (name: string) => ({ name });
		expect(
			bulkSummary("restart", {
				failed: [],
				ok: [named("a"), named("b"), named("c")],
			})
		).toEqual({ detail: null, ok: true, title: "3 restarted" });
		expect(
			bulkSummary("stop", {
				failed: [{ error: "Agent offline", server: named("Castle") }],
				ok: [named("a")],
			})
		).toEqual({
			detail: "Castle: Agent offline",
			ok: false,
			title: "1 stopped, 1 failed: Castle",
		});
		const failed = ["a", "b", "c", "d", "e"].map((name) => ({
			error: "x",
			server: named(name),
		}));
		expect(bulkSummary("start", { failed, ok: [] }).title).toBe(
			"5 failed: a, b, c and 2 more"
		);
	});
});
