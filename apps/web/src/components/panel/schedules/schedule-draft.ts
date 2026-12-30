import {
	isCronSyntax,
	type ScheduleDto,
	type ScheduleStep,
} from "@alchemy/shared/schedules";

import { defaultStep, stepError } from "@/lib/panel/schedule-steps";
import type { EditorDraft } from "@/lib/panel/schedule-templates";

import { type EditableStep, newStepKey } from "./steps-builder";
import {
	type TriggerDraft,
	triggerDraftError,
	triggerDraftFrom,
	triggerFromDraft,
} from "./trigger-picker";

/** `trigger` (batch 2) is absent on template drafts: they run at set times. */
export type Draft = EditorDraft & {
	steps: EditableStep[];
	trigger?: TriggerDraft;
};

const DEFAULT_CRON = "0 4 * * *";

export function triggerOf(draft: Draft): TriggerDraft {
	return draft.trigger ?? triggerDraftFrom(null);
}

export function scheduleInput(draft: Draft) {
	const trigger = triggerOf(draft);
	return {
		// Every schedule keeps a valid cron so older apps can list it.
		cron:
			trigger.mode === "cron" || isCronSyntax(draft.cron)
				? draft.cron.trim()
				: DEFAULT_CRON,
		enabled: draft.enabled,
		name: draft.name.trim(),
		onlyWhenEmpty: draft.onlyWhenEmpty,
		steps: draft.steps.map((step): ScheduleStep => step.step),
		timezone: draft.timezone,
		// Always sent: it tells the API this app knows triggers.
		trigger: triggerFromDraft(trigger),
	};
}

/** A new schedule starts in the zone its author sees times in. */
export function draftFrom(
	schedule: ScheduleDto | null,
	viewerZone: string
): Draft {
	if (schedule) {
		return {
			cron: schedule.cron,
			enabled: schedule.enabled,
			name: schedule.name,
			onlyWhenEmpty: schedule.onlyWhenEmpty,
			steps: schedule.steps.map((step) => ({ key: newStepKey(), step })),
			timezone: schedule.timezone,
			trigger: triggerDraftFrom(schedule.trigger),
		};
	}
	return {
		cron: "0 4 * * *",
		enabled: true,
		name: "Nightly restart",
		onlyWhenEmpty: false,
		steps: [
			{ key: newStepKey(), step: defaultStep("command") },
			{ key: newStepKey(), step: { seconds: 60, type: "wait" } },
			{ key: newStepKey(), step: defaultStep("power") },
		],
		timezone: viewerZone,
	};
}

/** What the editor opens with: a template never replaces a saved schedule. */
export function firstDrafts(
	schedule: ScheduleDto | null,
	template: { drafts: Draft[] } | null,
	viewerZone: string
): Draft[] {
	return template && !schedule
		? template.drafts
		: [draftFrom(schedule, viewerZone)];
}

/** The draft on screen; the last one when `index` is past the end. */
export function draftAt(drafts: readonly Draft[], index: number): Draft {
	return drafts[Math.min(index, drafts.length - 1)] ?? drafts[0];
}

/** First problem across every draft (prefixed with the name when several). */
export function validateDrafts(drafts: readonly Draft[]): string | null {
	for (const draft of drafts) {
		const error = validateDraft(draft);
		if (error) {
			return drafts.length > 1
				? `${draft.name.trim() || "Schedule"}: ${error}`
				: error;
		}
	}
	return null;
}

function validateDraft(draft: Draft): string | null {
	const name = draft.name.trim();
	if (name.length < 1 || name.length > 64) {
		return "Give the schedule a name (up to 64 characters)";
	}
	const trigger = triggerOf(draft);
	if (trigger.mode === "cron" && !isCronSyntax(draft.cron)) {
		return "The cron expression needs 5 fields: minute hour day month weekday";
	}
	const triggerError = triggerDraftError(trigger);
	if (triggerError) {
		return triggerError;
	}
	if (draft.steps.length === 0) {
		return "Add at least one step";
	}
	for (const [index, item] of draft.steps.entries()) {
		const error = stepError(item.step);
		if (error) {
			return `Step ${index + 1}: ${error}`;
		}
	}
	return null;
}
