"use client";

import type { ScheduleStep } from "@alchemy/shared/schedules";
import { Checkbox } from "@alchemy/ui/components/checkbox";
import { Label } from "@alchemy/ui/components/label";
import { useCallback } from "react";

import { withOnlyIfChanged } from "@/lib/panel/schedule-backup-changes";

type BackupStep = Extract<ScheduleStep, { type: "backup" }>;

/**
 * Parity gap 5: "Only if something changed" on a backup step. Off by
 * default, so existing schedules keep backing up every time.
 */
export function OnlyIfChangedOption({
	id,
	onChange,
	step,
}: {
	id: string;
	onChange: (step: ScheduleStep) => void;
	step: BackupStep;
}) {
	const onCheckedChange = useCallback(
		(checked: boolean) => onChange(withOnlyIfChanged(step, checked)),
		[onChange, step]
	);
	return (
		<div className="flex items-start gap-2 sm:col-span-2">
			<Checkbox
				checked={step.onlyIfChanged ?? false}
				id={`${id}-only-if-changed`}
				onCheckedChange={onCheckedChange}
			/>
			<Label className="grid gap-0.5" htmlFor={`${id}-only-if-changed`}>
				<span>Only if something changed</span>
				<span className="font-normal text-muted-foreground text-xs">
					Skips the backup when no file changed since this schedule's last
					backup, or when nobody played and only the game saved itself. Skipped
					runs do not count toward Keep last. When in doubt, it backs up.
				</span>
			</Label>
		</div>
	);
}
