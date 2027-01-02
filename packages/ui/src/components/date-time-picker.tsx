"use client";

import { Calendar } from "@alchemy/ui/components/calendar";
import { Input } from "@alchemy/ui/components/input";
import {
	InputGroup,
	InputGroupAddon,
	InputGroupButton,
	InputGroupInput,
} from "@alchemy/ui/components/input-group";
import { Label } from "@alchemy/ui/components/label";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@alchemy/ui/components/popover";
import {
	dateTimeText,
	dayOf,
	parseDateTime,
	parseTime,
	timeOf,
	timeText,
	valueAt,
} from "@alchemy/ui/lib/date-time";
import { CalendarIcon } from "lucide-react";
import { type ChangeEvent, useCallback, useId, useState } from "react";

const MIDNIGHT = "00:00";

/** The time under the calendar. Text that is no time is dropped on leaving. */
function TimeInput({
	disabled,
	onChange,
	time,
}: {
	disabled: boolean;
	onChange: (time: string) => void;
	time: string;
}) {
	const id = useId();
	const [typed, setTyped] = useState<string | null>(null);
	const onType = useCallback(
		(event: ChangeEvent<HTMLInputElement>) => {
			setTyped(event.target.value);
			const next = parseTime(event.target.value);
			if (next) {
				onChange(next);
			}
		},
		[onChange]
	);
	const onBlur = useCallback(() => setTyped(null), []);
	return (
		<div className="flex items-center justify-between gap-3">
			<Label htmlFor={id}>Time</Label>
			<Input
				aria-invalid={typed !== null && parseTime(typed) === null}
				autoComplete="off"
				className="w-32 tabular-nums"
				disabled={disabled}
				id={id}
				onBlur={onBlur}
				onChange={onType}
				placeholder="6:00 PM"
				value={typed ?? timeText(time)}
			/>
		</div>
	);
}

/**
 * The one date and time field: type it, or pick it from the calendar, which
 * opens in a popover and on a phone as the bottom drawer. It takes the place
 * of the browser's `datetime-local` and keeps its value: "YYYY-MM-DDTHH:mm"
 * without a zone, "" while the text is not a full date and time.
 */
function DateTimePicker({
	disabled = false,
	id,
	min,
	onChange,
	value,
}: {
	disabled?: boolean;
	id?: string;
	/** Earliest value: days before it are off, an earlier one is invalid. */
	min?: string;
	onChange: (value: string) => void;
	value: string;
}) {
	const [typed, setTyped] = useState<string | null>(null);
	// The time a typed date without one keeps, from before the typing began.
	const [time, setTime] = useState(() => timeOf(value));

	// The typed text stays as it is only while it stands for the value; another
	// value from outside shows itself.
	const typedValue = parseDateTime(typed ?? "", time) ?? "";
	const shown =
		typed !== null && typedValue === value ? typed : dateTimeText(value);
	const unread = shown.trim() !== "" && value === "";
	const early = Boolean(min && value && value < min);

	const onFocus = useCallback(() => {
		if (value) {
			setTime(timeOf(value));
		}
	}, [value]);
	const onType = useCallback(
		(event: ChangeEvent<HTMLInputElement>) => {
			setTyped(event.target.value);
			onChange(parseDateTime(event.target.value, time) ?? "");
		},
		[onChange, time]
	);
	const onBlur = useCallback(() => {
		// Text that could not be read stays, so it can be put right.
		if (value) {
			setTyped(null);
		}
	}, [value]);
	const onDay = useCallback(
		(picked: Date | undefined) => {
			if (picked) {
				setTyped(null);
				onChange(valueAt(picked, timeOf(value) || time || MIDNIGHT));
			}
		},
		[onChange, time, value]
	);
	const onTime = useCallback(
		(next: string) => {
			const current = dayOf(value);
			if (current) {
				setTyped(null);
				onChange(valueAt(current, next));
			}
		},
		[onChange, value]
	);

	const day = dayOf(value);
	const first = min ? dayOf(min) : undefined;
	return (
		<Popover>
			<InputGroup className="h-9">
				<InputGroupInput
					aria-invalid={unread || early}
					autoComplete="off"
					className="tabular-nums"
					disabled={disabled}
					id={id}
					onBlur={onBlur}
					onChange={onType}
					onFocus={onFocus}
					placeholder="Jan 3, 2027, 6:00 PM"
					spellCheck={false}
					value={shown}
				/>
				<InputGroupAddon align="inline-end">
					<PopoverTrigger
						aria-label="Open calendar"
						disabled={disabled}
						render={
							<InputGroupButton className="max-md:size-9" size="icon-sm" />
						}
					>
						<CalendarIcon />
					</PopoverTrigger>
				</InputGroupAddon>
			</InputGroup>
			{/* Outside the group: its addon takes every press inside it. */}
			<PopoverContent align="end" aria-label="Calendar" className="w-auto">
				<Calendar
					defaultMonth={day ?? first}
					disabled={first ? { before: first } : undefined}
					mode="single"
					onSelect={onDay}
					required
					selected={day}
				/>
				<TimeInput disabled={!day} onChange={onTime} time={timeOf(value)} />
			</PopoverContent>
		</Popover>
	);
}

export { DateTimePicker };
