"use client";

import { Button } from "@alchemy/ui/components/button";
import { cn } from "cn";
import { useCallback } from "react";

/*
 * The parts of tabs that slide on a phone (lib/tab-slide.ts has the rules,
 * hooks/use-tab-slide.ts an example). A bar of tabs needs BAR.
 */

/** How far a frame reaches past its content: to the edge of what holds it. */
const GUTTERS = {
	card: "max-md:-mx-5 max-md:px-5",
	none: "",
	page: "max-sm:-mx-4 max-sm:px-4 sm:max-md:-mx-6 sm:max-md:px-6",
};

/**
 * What the panes slide in. `gutter` is the side padding of the page or card
 * around it, so a pane leaves at that edge and not before.
 */
function SlideFrame({
	children,
	className,
	gutter = "page",
	ref,
	track,
}: {
	/** One element with `data-pane` for each tab that is on the page. */
	children: React.ReactNode;
	className?: string;
	gutter?: keyof typeof GUTTERS;
	ref: React.Ref<HTMLDivElement>;
	/** Classes of the element that holds the panes. */
	track?: string;
}) {
	return (
		<div
			className={cn(
				"scroll-mt-16 max-md:touch-pan-y max-md:touch-pinch-zoom",
				GUTTERS[gutter],
				className
			)}
			data-slot="slide-frame"
			ref={ref}
		>
			<div className={track}>{children}</div>
		</div>
	);
}

/** For the element that holds the tabs and the mark. */
const BAR = "relative isolate";

/**
 * The mark of the active tab while it slides; at rest the tab draws it
 * itself. `className` gives it that same look, and its top and height.
 */
function SlideMark({
	className,
	ref,
}: {
	className?: string;
	ref: React.Ref<HTMLSpanElement> | undefined;
}) {
	return (
		<span
			aria-hidden
			className={cn(
				"pointer-events-none absolute -z-10 hidden in-data-sliding:block",
				className
			)}
			data-slot="slide-mark"
			ref={ref}
		/>
	);
}

/** The mark of a row of `SlideChip`s. */
const CHIP_MARK =
	"top-0 h-8 rounded-md border border-transparent bg-clip-padding bg-secondary dark:bg-foreground/20";

/** A filter chip: one tab of a list that shows one kind of thing at a time. */
function SlideChip<T extends string>({
	active,
	children,
	onSelect,
	tab,
}: {
	active: boolean;
	children: React.ReactNode;
	onSelect: (tab: T) => void;
	tab: T;
}) {
	const onClick = useCallback(() => onSelect(tab), [onSelect, tab]);
	return (
		<Button
			aria-pressed={active}
			className={cn(
				"shrink-0 max-md:transition-none",
				active &&
					"in-data-sliding:bg-transparent dark:bg-foreground/20 dark:in-data-sliding:bg-transparent dark:hover:bg-foreground/25"
			)}
			data-tab={tab}
			onClick={onClick}
			size="sm"
			variant={active ? "secondary" : "ghost"}
		>
			{children}
		</Button>
	);
}

/*
 * Pills whose active one is filled with the text colour. The mark passes under
 * the labels, so while it slides each label turns to whatever the fill under
 * it is not: it is drawn as the difference to what is behind it. 0.7 comes out
 * as the muted label colour in light and in dark.
 */
const PILL_BAR = "relative isolate data-sliding:bg-background";
const PILL_MARK = "top-0 h-9 rounded-full bg-foreground";
const PILL =
	"h-9 rounded-full px-3.5 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring max-md:transition-none in-data-sliding:mix-blend-difference";
const PILL_ON =
	"bg-foreground text-background in-data-sliding:bg-transparent in-data-sliding:text-white";
const PILL_OFF =
	"text-muted-foreground hover:bg-subtle hover:text-foreground in-data-sliding:text-[oklch(0.7_0_0)]";

export {
	BAR,
	CHIP_MARK,
	PILL,
	PILL_BAR,
	PILL_MARK,
	PILL_OFF,
	PILL_ON,
	SlideChip,
	SlideFrame,
	SlideMark,
};
