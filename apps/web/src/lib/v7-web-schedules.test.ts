/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import {
	broadcastCommand,
	saveWorldCommand,
} from "@alchemy/shared/schedule-templates";
import { isTriggerBlindUpdate } from "@alchemy/shared/schedule-triggers";
import {
	CreateScheduleInputSchema,
	MAX_SCHEDULES_PER_SERVER,
	type ScheduleTrigger,
	UpdateScheduleInputSchema,
} from "@alchemy/shared/schedules";

import { quickCommands } from "./panel/game-helpers";
import { scheduleEnabledInput } from "./panel/schedule-steps";
import {
	createButtonLabel,
	editorDraftsFromTemplate,
	hibernateLast,
	missingPermissionsReason,
	PartialSaveError,
	remainingDrafts,
	saveSequentially,
	stepsNotAllowedReason,
	templateContext,
	templateOptions,
} from "./panel/schedule-templates";

describe("schedules with steps the member may not do", () => {
	test("names the missing permissions", () => {
		const steps = [
			{ type: "command" },
			{ type: "wait" },
			{ type: "power" },
		] as const;
		expect(stepsNotAllowedReason(steps, () => false)).toBe(
			"Needs the Run commands and Power permissions"
		);
		expect(stepsNotAllowedReason(steps, (p) => p === "power")).toBe(
			"Needs the Run commands permission"
		);
	});

	test("nothing to say when every step is allowed", () => {
		expect(stepsNotAllowedReason([{ type: "power" }], () => true)).toBeNull();
		expect(stepsNotAllowedReason([{ type: "wait" }], () => false)).toBeNull();
	});
});

describe("pause and turn on", () => {
	test("restates the trigger of schedules that do not run on cron", () => {
		const triggers: ScheduleTrigger[] = [
			{ event: "server_started", kind: "event" },
			{ kind: "after", on: "success", scheduleId: "a".repeat(24) },
			{ at: "2026-12-31T18:00", kind: "once" },
		];
		for (const trigger of triggers) {
			for (const enabled of [true, false]) {
				const input = scheduleEnabledInput({ trigger }, enabled);
				expect(input).toEqual({ enabled, trigger });
				expect(UpdateScheduleInputSchema.safeParse(input).success).toBe(true);
				expect(isTriggerBlindUpdate(trigger, input)).toBe(false);
			}
		}
	});

	test("sends only the switch for cron schedules", () => {
		expect(scheduleEnabledInput({}, false)).toEqual({ enabled: false });
	});
});

describe("schedule template picker", () => {
	const ctx = templateContext({
		gameId: "minecraft-java",
		offsiteBackups: true,
		planBackupSlots: 10,
		timezone: "Europe/Berlin",
		trial: false,
	});
	const all = () => true;

	test("context maps plan slots and features", () => {
		expect(ctx.backupSlots).toBe(true);
		expect(
			templateContext({
				gameId: "cs2",
				offsiteBackups: true,
				planBackupSlots: 0,
				timezone: "UTC",
				trial: true,
			})
		).toMatchObject({ backupSlots: false, trial: true });
	});

	test("every option prefills valid schedules in the browser zone", () => {
		const options = templateOptions(ctx, all, MAX_SCHEDULES_PER_SERVER);
		expect(options.map((o) => o.template.id)).toContain("save-world");
		let key = 0;
		for (const option of options) {
			expect(option.disabledReason).toBeNull();
			const drafts = editorDraftsFromTemplate(option.drafts, () => {
				key += 1;
				return `k${key}`;
			});
			for (const draft of drafts) {
				expect(draft.timezone).toBe("Europe/Berlin");
				const input = {
					...draft,
					steps: draft.steps.map((item) => item.step),
				};
				expect(CreateScheduleInputSchema.safeParse(input).success).toBe(true);
				expect(new Set(draft.steps.map((s) => s.key)).size).toBe(
					draft.steps.length
				);
			}
		}
	});

	test("daily restart prefill uses the shared broadcast and save commands", () => {
		const option = templateOptions(ctx, all, 5).find(
			(o) => o.template.id === "daily-restart-warnings"
		);
		const [draft] = editorDraftsFromTemplate(option?.drafts ?? [], () => "k");
		const commands = draft?.steps
			.map((item) => item.step)
			.filter((step) => step.type === "command")
			.map((step) => (step.type === "command" ? step.command : ""));
		expect(commands?.[0]).toBe(
			broadcastCommand("minecraft-java", "Server restarting in 15 minutes")
		);
		expect(commands).toContain(saveWorldCommand("minecraft-java") ?? "");
		expect(draft?.steps.at(-1)?.step).toEqual({
			action: "restart",
			type: "power",
		});
	});

	test("missing permissions disable a template with a reason", () => {
		const can = (permission: string) => permission === "schedules";
		const restart = templateOptions(ctx, can, 5).find(
			(o) => o.template.id === "daily-restart-warnings"
		);
		expect(restart?.missing.sort()).toEqual(["console.write", "power"]);
		expect(restart?.disabledReason).toBe(
			"Needs the Run commands and Power permissions"
		);
		expect(missingPermissionsReason(["backups"])).toBe(
			"Needs the Backups permission"
		);
	});

	test("multi-schedule templates need enough free slots", () => {
		const sleep = (remaining: number) =>
			templateOptions(ctx, all, remaining).find(
				(o) => o.template.id === "sleep-overnight"
			);
		expect(sleep(2)?.drafts).toHaveLength(2);
		expect(sleep(2)?.disabledReason).toBeNull();
		expect(sleep(1)?.disabledReason).toBe("Needs 2 free schedule slots");
		expect(sleep(0)?.disabledReason).toBe("No free schedule slots");
		expect(createButtonLabel(2)).toBe("Create 2 schedules");
		expect(createButtonLabel(1)).toBe("Create schedule");
	});

	test("sleep overnight saves the wake before the hibernate", () => {
		const option = templateOptions(ctx, all, 5).find(
			(o) => o.template.id === "sleep-overnight"
		);
		const drafts = editorDraftsFromTemplate(option?.drafts ?? [], () => "k");
		const types = drafts.map((draft) => draft.steps.map((s) => s.step.type));
		const firstHibernate = types.findIndex((t) => t.includes("hibernate"));
		const firstWake = types.findIndex((t) => t.includes("wake"));
		expect(firstWake).toBeGreaterThanOrEqual(0);
		expect(firstHibernate).toBeGreaterThan(firstWake);
		expect(
			hibernateLast([
				{ id: "a", steps: [{ type: "hibernate" as const }] },
				{ id: "b", steps: [{ type: "wake" as const }] },
				{ id: "c", steps: [{ seconds: 5, type: "wait" as const }] },
			]).map((d) => d.id)
		).toEqual(["b", "c", "a"]);
	});

	test("a failing second create leaves only the unsaved draft", async () => {
		const drafts = ["wake", "sleep"];
		const created: string[] = [];
		const run = saveSequentially(
			drafts,
			(name) => {
				if (name === "sleep") {
					return Promise.reject(new Error("409 slot limit"));
				}
				created.push(name);
				return Promise.resolve({ name });
			},
			(saved, failed, cause) =>
				`saved ${saved.length}, ${failed} failed: ${(cause as Error).message}`
		);
		const error = await run.catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(PartialSaveError);
		const partial = error as PartialSaveError<{ name: string }>;
		expect(partial.saved).toEqual([{ name: "wake" }]);
		expect(partial.message).toBe("saved 1, sleep failed: 409 slot limit");
		expect(remainingDrafts(drafts, partial.saved.length)).toEqual(["sleep"]);
		expect(created).toEqual(["wake"]);
		expect(
			await saveSequentially(
				drafts,
				(n) => Promise.resolve(n),
				() => ""
			)
		).toEqual(drafts);
	});

	test("trials don't get the sleep template", () => {
		const trial = templateContext({
			gameId: "minecraft-java",
			offsiteBackups: false,
			planBackupSlots: 0,
			timezone: "UTC",
			trial: true,
		});
		expect(
			templateOptions(trial, all, 5).some(
				(o) => o.template.id === "sleep-overnight"
			)
		).toBe(false);
	});

	test("quick commands come from the shared helpers", () => {
		for (const gameId of [
			"minecraft-java",
			"minecraft-bedrock",
			"cs2",
			"tf2",
		] as const) {
			const say = quickCommands(gameId).find((c) => c.label === "say");
			expect(say?.command).toBe(broadcastCommand(gameId, "{arg}"));
			const save = saveWorldCommand(gameId);
			expect(quickCommands(gameId).some((c) => c.command === save)).toBe(
				save !== null
			);
		}
	});
});
