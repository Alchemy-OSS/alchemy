import type { ScheduleStep } from "@alchemy/shared/schedules";

type BackupStep = Extract<ScheduleStep, { type: "backup" }>;

/**
 * Parity gap 5: set or clear "only if something changed" on a backup step.
 * Off removes the field, so a saved schedule looks like one from before the
 * option existed.
 */
export function withOnlyIfChanged(
	step: BackupStep,
	checked: boolean
): BackupStep {
	const { onlyIfChanged: _previous, ...rest } = step;
	return checked ? { ...rest, onlyIfChanged: true } : rest;
}

/** Summary suffix of a backup step ("Back up as ..., only if something changed"). */
export function onlyIfChangedSuffix(step: BackupStep): string {
	return step.onlyIfChanged ? ", only if something changed" : "";
}
