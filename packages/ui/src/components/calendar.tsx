"use client";

import { buttonVariants } from "@alchemy/ui/components/button";
import { cn } from "cn";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { type ComponentProps, useEffect, useRef } from "react";
import {
	type ChevronProps,
	type DayButtonProps,
	DayPicker,
} from "react-day-picker";

const NAV_BUTTON = cn(
	buttonVariants({ size: "icon", variant: "ghost" }),
	"aria-disabled:pointer-events-none aria-disabled:opacity-50"
);

const CLASS_NAMES = {
	button_next: NAV_BUTTON,
	button_previous: NAV_BUTTON,
	caption_label: "font-medium text-sm",
	day: "flex-1 p-0 text-center",
	month: "flex w-full flex-col gap-2",
	month_caption: "flex h-9 items-center justify-center",
	month_grid: "w-full border-collapse",
	months: "relative flex flex-col gap-4",
	nav: "absolute inset-x-0 top-0 flex items-center justify-between",
	week: "mt-1 flex w-full",
	weekday: "flex-1 font-normal text-muted-foreground text-xs",
	weekdays: "flex",
};

function CalendarChevron({ className, orientation }: ChevronProps) {
	const Icon = orientation === "left" ? ChevronLeftIcon : ChevronRightIcon;
	return <Icon className={cn("size-4", className)} />;
}

function CalendarDayButton({
	className,
	day,
	modifiers,
	...props
}: DayButtonProps) {
	const ref = useRef<HTMLButtonElement>(null);
	// The arrow keys move the calendar's focus; the button has to follow it.
	useEffect(() => {
		if (modifiers.focused) {
			ref.current?.focus();
		}
	}, [modifiers.focused]);
	return (
		<button
			{...props}
			className={cn(
				buttonVariants({ variant: "ghost" }),
				"h-(--cell-size) w-full min-w-(--cell-size) px-0 font-normal text-foreground tabular-nums",
				modifiers.today && "bg-accent",
				modifiers.outside && "text-muted-foreground",
				modifiers.selected &&
					"bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground",
				className
			)}
			data-day={day.date.toLocaleDateString("en-CA")}
			ref={ref}
			type="button"
		/>
	);
}

const COMPONENTS = { Chevron: CalendarChevron, DayButton: CalendarDayButton };

/**
 * The shadcn calendar. On a phone it fills its drawer with cells a thumb can
 * hit. The caption is always a label: the month and year dropdowns of
 * react-day-picker are the browser's own selects.
 */
function Calendar({ className, ...props }: ComponentProps<typeof DayPicker>) {
	return (
		<DayPicker
			showOutsideDays
			{...props}
			captionLayout="label"
			className={cn(
				"w-full [--cell-size:--spacing(10)] md:w-fit md:[--cell-size:--spacing(9)]",
				className
			)}
			classNames={CLASS_NAMES}
			components={COMPONENTS}
			data-slot="calendar"
		/>
	);
}

export { Calendar };
