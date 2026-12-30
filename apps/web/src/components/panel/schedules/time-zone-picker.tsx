"use client";

import { Button } from "@alchemy/ui/components/button";
import {
	Command,
	CommandEmpty,
	CommandInput,
	CommandItem,
	CommandList,
} from "@alchemy/ui/components/command";
import { Label } from "@alchemy/ui/components/label";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@alchemy/ui/components/popover";
import { ChevronsUpDown, Globe } from "lucide-react";
import { useCallback, useId, useMemo, useState } from "react";

import { timeZoneOptions } from "@/lib/panel/cron";
import { timeZoneButtonName, timeZoneLabel } from "@/lib/time-zone";

function ZoneItem({
	zone,
	onPick,
}: {
	zone: string;
	onPick: (zone: string) => void;
}) {
	const onSelect = useCallback(() => onPick(zone), [onPick, zone]);
	return (
		<CommandItem onSelect={onSelect} value={zone}>
			{timeZoneLabel(zone)}
		</CommandItem>
	);
}

/** Offers "Auto" above the zones: the browser's own, wherever it is. */
export interface AutoTimeZone {
	onPick: () => void;
	selected: boolean;
	/** The zone Auto stands for right now. */
	zone: string;
}

/** Searchable IANA time zone select (Intl.supportedValuesOf) with its label. */
export function TimeZonePicker({
	auto,
	label,
	value,
	onChange,
	disabled,
}: {
	auto?: AutoTimeZone;
	label: string;
	value: string;
	onChange: (zone: string) => void;
	disabled?: boolean;
}) {
	const id = useId();
	const [open, setOpen] = useState(false);
	const zones = useMemo(() => timeZoneOptions(value), [value]);
	const onPick = useCallback(
		(zone: string) => {
			onChange(zone);
			setOpen(false);
		},
		[onChange]
	);
	const autoLabel = auto ? `Auto (${timeZoneLabel(auto.zone)})` : null;
	const shown = autoLabel && auto?.selected ? autoLabel : timeZoneLabel(value);
	const onPickAuto = useCallback(() => {
		auto?.onPick();
		setOpen(false);
	}, [auto]);
	return (
		<>
			<Label htmlFor={id}>{label}</Label>
			<Popover onOpenChange={setOpen} open={open}>
				<PopoverTrigger
					aria-label={timeZoneButtonName(label, shown)}
					disabled={disabled}
					id={id}
					render={
						<Button
							className="w-full justify-between font-normal"
							type="button"
							variant="outline"
						/>
					}
				>
					<span className="inline-flex min-w-0 items-center gap-1.5">
						<Globe className="size-3.5 opacity-60" />
						<span className="truncate">{shown}</span>
					</span>
					<ChevronsUpDown className="opacity-50" />
				</PopoverTrigger>
				<PopoverContent align="start" className="w-72 p-0">
					<Command>
						<CommandInput placeholder="Search time zones…" />
						<CommandList>
							<CommandEmpty>No time zone found.</CommandEmpty>
							{autoLabel ? (
								<CommandItem onSelect={onPickAuto} value={autoLabel}>
									{autoLabel}
								</CommandItem>
							) : null}
							{zones.map((zone) => (
								<ZoneItem key={zone} onPick={onPick} zone={zone} />
							))}
						</CommandList>
					</Command>
				</PopoverContent>
			</Popover>
		</>
	);
}
