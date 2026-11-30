"use client";

import { TRIGGER_EVENT_LABELS } from "@alchemy/shared/schedule-triggers";
import {
	isLocalDateTime,
	MAX_AFTER_CHAIN_DEPTH,
	MAX_WAIT_SECONDS,
	MIN_SCHEDULE_INTERVAL_MS,
	SCHEDULE_TRIGGER_EVENTS,
	type ScheduleAfterOutcome,
	type ScheduleDto,
	type ScheduleTrigger,
	type ScheduleTriggerEvent,
} from "@alchemy/shared/schedules";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@alchemy/ui/components/select";
import { useCallback, useId } from "react";

/**
 * "When" part of the schedule editor (batch 2 triggers): at set times
 * (cron, as before), when something happens, after another schedule, or
 * once at a date and time.
 */

export type TriggerMode = "cron" | "event" | "after" | "once";

export interface TriggerDraft {
	/** Once: local "YYYY-MM-DDTHH:mm" in the schedule's time zone. */
	at: string;
	/** After: minutes to wait once the other schedule ended. */
	delayMinutes: number;
	event: ScheduleTriggerEvent;
	mode: TriggerMode;
	on: ScheduleAfterOutcome;
	/** After: the other schedule ("" until one is picked). */
	scheduleId: string;
}

export const MODE_LABELS: Record<TriggerMode, string> = {
	after: "After another schedule",
	cron: "At set times",
	event: "When something happens",
	once: "Once",
};

const MODES: readonly TriggerMode[] = ["cron", "event", "after", "once"];

const OUTCOME_LABELS: Record<ScheduleAfterOutcome, string> = {
	any: "Ends either way",
	failure: "Fails",
	success: "Succeeds",
};

const OUTCOMES: readonly ScheduleAfterOutcome[] = ["success", "failure", "any"];

const MAX_DELAY_MINUTES = Math.floor(MAX_WAIT_SECONDS / 60);
const MIN_MINUTES = Math.round(MIN_SCHEDULE_INTERVAL_MS / 60_000);

const pad = (value: number) => String(value).padStart(2, "0");

/** Tomorrow at 18:00 local time, as "YYYY-MM-DDTHH:mm". */
function defaultOnceAt(now = new Date()): string {
	const date = new Date(now.getTime() + 24 * 3_600_000);
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T18:00`;
}

/** Editor state for a stored trigger (absent means at set times). */
export function triggerDraftFrom(
	trigger: ScheduleTrigger | null | undefined
): TriggerDraft {
	const draft: TriggerDraft = {
		at: defaultOnceAt(),
		delayMinutes: 0,
		event: "server_started",
		mode: "cron",
		on: "success",
		scheduleId: "",
	};
	if (!trigger || trigger.kind === "cron") {
		return draft;
	}
	if (trigger.kind === "event") {
		return { ...draft, event: trigger.event, mode: "event" };
	}
	if (trigger.kind === "once") {
		return { ...draft, at: trigger.at, mode: "once" };
	}
	return {
		...draft,
		delayMinutes: Math.round((trigger.delaySeconds ?? 0) / 60),
		mode: "after",
		on: trigger.on,
		scheduleId: trigger.scheduleId,
	};
}

/** The trigger to send (always sent, so the API knows this client knows triggers). */
export function triggerFromDraft(draft: TriggerDraft): ScheduleTrigger {
	switch (draft.mode) {
		case "event":
			return { event: draft.event, kind: "event" };
		case "after":
			return {
				...(draft.delayMinutes > 0
					? { delaySeconds: Math.round(draft.delayMinutes) * 60 }
					: {}),
				kind: "after",
				on: draft.on,
				scheduleId: draft.scheduleId,
			};
		case "once":
			return { at: draft.at, kind: "once" };
		default:
			return { kind: "cron" };
	}
}

/** First problem of the "When" part (null when it can be saved). */
export function triggerDraftError(draft: TriggerDraft): string | null {
	if (draft.mode === "after" && !draft.scheduleId) {
		return "Pick the schedule this one runs after";
	}
	if (
		draft.mode === "after" &&
		!(
			Number.isInteger(draft.delayMinutes) &&
			draft.delayMinutes >= 0 &&
			draft.delayMinutes <= MAX_DELAY_MINUTES
		)
	) {
		return `The wait can be 0 to ${MAX_DELAY_MINUTES} minutes`;
	}
	if (draft.mode === "once" && !isLocalDateTime(draft.at)) {
		return "Pick a date and time";
	}
	return null;
}

const modeLabel = (value: string) =>
	MODE_LABELS[value as TriggerMode] ?? MODE_LABELS.cron;
const eventLabel = (value: string) =>
	TRIGGER_EVENT_LABELS[value as ScheduleTriggerEvent] ?? "";
const outcomeLabel = (value: string) =>
	OUTCOME_LABELS[value as ScheduleAfterOutcome] ?? "";

/** The "When" select. */
export function TriggerModeSelect({
	value,
	onChange,
}: {
	value: TriggerMode;
	onChange: (mode: TriggerMode) => void;
}) {
	const id = useId();
	const onValue = useCallback(
		(next: string | null) => {
			if (next && MODES.includes(next as TriggerMode)) {
				onChange(next as TriggerMode);
			}
		},
		[onChange]
	);
	return (
		<div className="grid gap-1.5 sm:col-span-2">
			<Label htmlFor={id}>When</Label>
			<Select onValueChange={onValue} value={value}>
				<SelectTrigger className="w-full" id={id}>
					<SelectValue>{modeLabel}</SelectValue>
				</SelectTrigger>
				<SelectContent>
					{MODES.map((mode) => (
						<SelectItem key={mode} value={mode}>
							{MODE_LABELS[mode]}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
		</div>
	);
}

/** Fields of the event, after and once modes. */
export function TriggerFields({
	draft,
	onChange,
	others,
}: {
	draft: TriggerDraft;
	onChange: (next: Partial<TriggerDraft>) => void;
	/** Other schedules of this server (for "After another schedule"). */
	others: readonly Pick<ScheduleDto, "id" | "name">[];
}) {
	const eventId = useId();
	const afterId = useId();
	const outcomeId = useId();
	const delayId = useId();
	const atId = useId();
	const onEvent = useCallback(
		(value: string | null) => {
			if (value) {
				onChange({ event: value as ScheduleTriggerEvent });
			}
		},
		[onChange]
	);
	const onSchedule = useCallback(
		(value: string | null) => onChange({ scheduleId: value ?? "" }),
		[onChange]
	);
	const onOutcome = useCallback(
		(value: string | null) => {
			if (value) {
				onChange({ on: value as ScheduleAfterOutcome });
			}
		},
		[onChange]
	);
	const onDelay = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			onChange({ delayMinutes: Number(event.target.value) }),
		[onChange]
	);
	const onAt = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			onChange({ at: event.target.value }),
		[onChange]
	);
	const scheduleLabel = useCallback(
		(value: string) =>
			others.find((item) => item.id === value)?.name ?? "Pick a schedule",
		[others]
	);

	if (draft.mode === "event") {
		return (
			<div className="grid gap-1.5 sm:col-span-2">
				<Label htmlFor={eventId}>What happens</Label>
				<Select onValueChange={onEvent} value={draft.event}>
					<SelectTrigger className="w-full" id={eventId}>
						<SelectValue>{eventLabel}</SelectValue>
					</SelectTrigger>
					<SelectContent>
						{SCHEDULE_TRIGGER_EVENTS.map((item) => (
							<SelectItem key={item} value={item}>
								{TRIGGER_EVENT_LABELS[item]}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				<p className="text-muted-foreground text-xs">
					Runs only while the server is awake. It never wakes a sleeping server.
					Runs of one schedule are at least {MIN_MINUTES} minutes apart;
					anything sooner is skipped.
				</p>
			</div>
		);
	}

	if (draft.mode === "after") {
		return (
			<>
				<div className="grid gap-1.5">
					<Label htmlFor={afterId}>After</Label>
					<Select onValueChange={onSchedule} value={draft.scheduleId || null}>
						<SelectTrigger className="w-full" id={afterId}>
							<SelectValue>{scheduleLabel}</SelectValue>
						</SelectTrigger>
						<SelectContent>
							{others.map((item) => (
								<SelectItem key={item.id} value={item.id}>
									{item.name}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
					{others.length === 0 ? (
						<p className="text-muted-foreground text-xs">
							Create another schedule first.
						</p>
					) : null}
				</div>
				<div className="grid gap-1.5">
					<Label htmlFor={outcomeId}>When it</Label>
					<Select onValueChange={onOutcome} value={draft.on}>
						<SelectTrigger className="w-full" id={outcomeId}>
							<SelectValue>{outcomeLabel}</SelectValue>
						</SelectTrigger>
						<SelectContent>
							{OUTCOMES.map((item) => (
								<SelectItem key={item} value={item}>
									{OUTCOME_LABELS[item]}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
				<div className="grid gap-1.5 sm:col-span-2">
					<Label htmlFor={delayId}>Then wait (minutes)</Label>
					<Input
						id={delayId}
						max={MAX_DELAY_MINUTES}
						min={0}
						onChange={onDelay}
						step={1}
						type="number"
						value={draft.delayMinutes}
					/>
					<p className="text-muted-foreground text-xs">
						Runs only while the server is awake. A chain of schedules can be at
						most {MAX_AFTER_CHAIN_DEPTH} long and can never loop back.
					</p>
				</div>
			</>
		);
	}

	if (draft.mode === "once") {
		return (
			<div className="grid gap-1.5 sm:col-span-2">
				<Label htmlFor={atId}>Date and time</Label>
				<Input
					id={atId}
					onChange={onAt}
					type="datetime-local"
					value={draft.at}
				/>
				<p className="text-muted-foreground text-xs">
					In the time zone below. After it runs, the schedule switches itself
					off and keeps its last log.
				</p>
			</div>
		);
	}

	return null;
}
