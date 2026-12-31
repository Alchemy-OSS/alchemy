"use client";

import type { ScheduleDto, SchedulesResponse } from "@alchemy/shared/schedules";
import { Badge } from "@alchemy/ui/components/badge";
import { Button } from "@alchemy/ui/components/button";
import { Switch } from "@alchemy/ui/components/switch";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
	Copy,
	Loader2,
	Pencil,
	Play,
	ShieldOff,
	Trash2,
	Users,
} from "lucide-react";
import { useCallback } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { panelKeys } from "@/lib/panel/queries";
import {
	mergeSchedule,
	scheduleCreatorLabel,
	scheduleDisabledReason,
	stepSummary,
} from "@/lib/panel/schedule-steps";
import { stepsNotAllowedReason } from "@/lib/panel/schedule-templates";

import { usePanel } from "../panel-context";
import { LastRun } from "./last-run";
import { ScheduleWhen } from "./schedule-when";
import { setScheduleEnabled } from "./set-schedule-enabled";

/** One schedule in the list, with its switch and buttons. */
export function ScheduleItem({
	canDuplicate,
	duplicating,
	now,
	schedule,
	onDuplicate,
	onEdit,
	onDelete,
	nameOf,
}: {
	canDuplicate: boolean;
	duplicating: boolean;
	now: number;
	schedule: ScheduleDto;
	onDuplicate: (schedule: ScheduleDto) => void;
	onEdit: (schedule: ScheduleDto) => void;
	onDelete: (schedule: ScheduleDto) => void;
	/** Name of another schedule of this server (for "After 'X' succeeds"). */
	nameOf: (id: string) => string | null;
}) {
	const { can, server } = usePanel();
	const queryClient = useQueryClient();
	const key = panelKeys.schedules(server.id);
	const setSchedule = useCallback(
		(next: ScheduleDto) =>
			queryClient.setQueryData<SchedulesResponse>(key, (prev) =>
				mergeSchedule(prev, next)
			),
		[key, queryClient]
	);
	const toggle = useMutation({
		mutationFn: (next: boolean) =>
			setScheduleEnabled(server.id, schedule, next),
		onError: (error) => toast.error(`Could not update: ${errorMessage(error)}`),
		onSuccess: setSchedule,
	});
	const run = useMutation({
		mutationFn: () => api.schedules.run(server.id, schedule.id),
		onError: (error) => toast.error(`Run failed: ${errorMessage(error)}`),
		onSuccess: (next) => {
			setSchedule(next);
			toast.success(`Running "${schedule.name}"`);
		},
	});
	const onToggle = useCallback(
		(checked: boolean) => toggle.mutate(checked),
		[toggle]
	);
	const onRun = useCallback(() => run.mutate(), [run]);
	const edit = useCallback(() => onEdit(schedule), [onEdit, schedule]);
	const remove = useCallback(() => onDelete(schedule), [onDelete, schedule]);
	const duplicate = useCallback(
		() => onDuplicate(schedule),
		[onDuplicate, schedule]
	);
	const running = schedule.lastRun?.status === "running";
	const disabledReason = scheduleDisabledReason(schedule);
	const creator = scheduleCreatorLabel(schedule);
	// The API refuses a change, a run or a copy without the steps' permissions.
	const notAllowed = stepsNotAllowedReason(schedule.steps, can);
	const enabled = toggle.isPending
		? Boolean(toggle.variables)
		: schedule.enabled;

	return (
		<li className="grid gap-3 rounded-xl bg-card p-4">
			<div className="flex flex-col gap-3 sm:flex-row sm:items-start">
				<div className="min-w-0 flex-1 space-y-1">
					<p className="flex flex-wrap items-center gap-2 font-medium text-sm">
						{schedule.name}
						{schedule.onlyWhenEmpty ? (
							<Badge title="Only runs when nobody is online" variant="outline">
								<Users /> empty only
							</Badge>
						) : null}
						{disabledReason ? (
							<Badge variant="destructive">
								<ShieldOff /> {disabledReason}
							</Badge>
						) : null}
					</p>
					{disabledReason ? (
						<p className="text-muted-foreground text-xs">
							Whoever created this schedule no longer has every permission its
							steps need, so it was switched off. Review the steps and turn it
							back on to resume.
						</p>
					) : null}
					<ScheduleWhen
						creator={creator}
						nameOf={nameOf}
						now={now}
						schedule={schedule}
					/>
					<p className="mt-1 text-muted-foreground text-xs">
						{schedule.steps
							.map((step, index) => `${index + 1}. ${stepSummary(step)}`)
							.join("  →  ")}
					</p>
					{notAllowed ? (
						<p className="text-muted-foreground text-xs">
							{notAllowed} to run, switch or copy this schedule.
						</p>
					) : null}
				</div>
				<div className="flex shrink-0 items-center gap-1">
					<Switch
						aria-label={enabled ? "Disable schedule" : "Enable schedule"}
						checked={enabled}
						disabled={toggle.isPending || notAllowed !== null}
						onCheckedChange={onToggle}
					/>
					<Button
						disabled={running || run.isPending || notAllowed !== null}
						onClick={onRun}
						size="sm"
						variant="outline"
					>
						{running || run.isPending ? (
							<Loader2 className="animate-spin" />
						) : (
							<Play />
						)}
						Run now
					</Button>
					<Button
						aria-label={`Edit ${schedule.name}`}
						onClick={edit}
						size="icon-sm"
						title="Edit"
						variant="ghost"
					>
						<Pencil />
					</Button>
					<Button
						aria-label={`Duplicate ${schedule.name}`}
						disabled={!canDuplicate || duplicating || notAllowed !== null}
						onClick={duplicate}
						size="icon-sm"
						title={
							canDuplicate
								? "Duplicate (the copy starts paused)"
								: "All schedules are used"
						}
						variant="ghost"
					>
						{duplicating ? <Loader2 className="animate-spin" /> : <Copy />}
					</Button>
					<Button
						aria-label={`Delete ${schedule.name}`}
						disabled={running}
						onClick={remove}
						size="icon-sm"
						title="Delete"
						variant="ghost"
					>
						<Trash2 />
					</Button>
				</div>
			</div>
			<LastRun schedule={schedule} />
		</li>
	);
}
