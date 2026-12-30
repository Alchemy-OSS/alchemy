import { describe, expect, test } from "bun:test";

import { GAME_LIST } from "./games";
import {
	broadcastCommand,
	SCHEDULE_TEMPLATE_IDS,
	SCHEDULE_TEMPLATES,
	type ScheduleTemplateContext,
	saveWorldCommand,
	scheduleTemplatePermissions,
	scheduleTemplatesFor,
} from "./schedule-templates";
import {
	CreateScheduleInputSchema,
	MAX_SCHEDULE_STEPS,
	MAX_WAIT_SECONDS,
} from "./schedules";

/** v7 P2: the schedule templates offered per game and what each one needs. */

function ctx(
	overrides: Partial<ScheduleTemplateContext> = {}
): ScheduleTemplateContext {
	return {
		backupSlots: true,
		gameId: "minecraft-java",
		offsiteBackups: true,
		timezone: "Europe/Berlin",
		trial: false,
		...overrides,
	};
}

describe("v7 schedule templates (P2)", () => {
	test("ids are the declared list", () => {
		expect(SCHEDULE_TEMPLATES.map((template) => template.id)).toEqual([
			...SCHEDULE_TEMPLATE_IDS,
		]);
	});

	test("every template of every game parses as a create input", () => {
		for (const game of GAME_LIST) {
			for (const template of scheduleTemplatesFor(ctx({ gameId: game.id }))) {
				for (const draft of template.schedules(ctx({ gameId: game.id }))) {
					const parsed = CreateScheduleInputSchema.safeParse(draft);
					expect(parsed.success).toBe(true);
					expect(draft.steps.length).toBeLessThanOrEqual(MAX_SCHEDULE_STEPS);
					for (const step of draft.steps) {
						if (step.type === "wait") {
							expect(step.seconds).toBeLessThanOrEqual(MAX_WAIT_SECONDS);
						}
					}
					expect(draft.timezone).toBe("Europe/Berlin");
				}
			}
		}
	});

	test("restart warnings count down 15/5/1 minutes before restarting", () => {
		const template = SCHEDULE_TEMPLATES.find(
			(entry) => entry.id === "daily-restart-warnings"
		);
		const [draft] = template?.schedules(ctx()) ?? [];
		const waits = (draft?.steps ?? [])
			.filter((step) => step.type === "wait")
			.map((step) => (step.type === "wait" ? step.seconds : 0));
		expect(waits).toEqual([600, 240, 60, 5]);
		// The countdown ends at 05:00, as the template says.
		const [minute, hour] = (draft?.cron ?? "").split(" ").map(Number);
		const countdown = waits.slice(0, 3).reduce((sum, wait) => sum + wait, 0);
		expect((hour ?? 0) * 60 + (minute ?? 0) + countdown / 60).toBe(5 * 60);
		expect(template?.description).toContain("restarts at 05:00");
		expect(draft?.steps.at(-1)).toEqual({ action: "restart", type: "power" });
		expect(draft?.steps[0]).toEqual({
			command: "say Server restarting in 15 minutes",
			type: "command",
		});
		// Source games have no save command, so no save step.
		const [cs2] = template?.schedules(ctx({ gameId: "cs2" })) ?? [];
		expect(
			cs2?.steps.some(
				(step) => step.type === "command" && step.command === "save-all"
			)
		).toBe(false);
	});

	test("game filter, trial filter and offsite flag", () => {
		const ids = (c: ScheduleTemplateContext) =>
			scheduleTemplatesFor(c).map((template) => template.id);
		expect(ids(ctx())).toContain("save-world");
		expect(ids(ctx({ gameId: "tf2" }))).not.toContain("save-world");
		expect(ids(ctx({ trial: true }))).not.toContain("sleep-overnight");
		const nightly = SCHEDULE_TEMPLATES.find(
			(entry) => entry.id === "nightly-backup"
		);
		const offsiteOf = (c: ScheduleTemplateContext) => {
			const step = nightly?.schedules(c)[0]?.steps[0];
			return step?.type === "backup" ? step.offsite : undefined;
		};
		expect(offsiteOf(ctx())).toBe(true);
		expect(offsiteOf(ctx({ backupSlots: false }))).toBe(false);
		expect(offsiteOf(ctx({ offsiteBackups: false }))).toBe(false);
	});

	test("sleep overnight is two schedules: hibernate when empty, then wake", () => {
		const sleep = SCHEDULE_TEMPLATES.find(
			(entry) => entry.id === "sleep-overnight"
		);
		const drafts = sleep?.schedules(ctx()) ?? [];
		expect(drafts.map((draft) => [draft.cron, draft.onlyWhenEmpty])).toEqual([
			["0 2 * * *", true],
			["0 16 * * *", false],
		]);
	});

	test("required permissions include schedules plus every step's permission", () => {
		const weekly = SCHEDULE_TEMPLATES.find(
			(entry) => entry.id === "weekly-backup-restart"
		);
		expect(
			weekly ? scheduleTemplatePermissions(weekly, ctx()).sort() : []
		).toEqual(["backups", "console.write", "power", "schedules"]);
	});

	test("command helpers", () => {
		expect(broadcastCommand("minecraft-bedrock", "hi")).toBe("say hi");
		expect(saveWorldCommand("minecraft-java")).toBe("save-all");
		expect(saveWorldCommand("cs2")).toBeNull();
	});
});
