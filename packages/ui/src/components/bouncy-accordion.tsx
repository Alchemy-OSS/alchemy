"use client";
// Bouncy Accordion from beUI (beui.dev/components/motion/bouncy-accordion),
// MIT licence, github.com/starc007/ui-components. Changes for Alchemy:
// `multiple` (several rows open at once, for the docs' API reference),
// `radius`, titles that may wrap through `classNames.title`, and springs that
// load when the accordion comes near the screen: they are the largest script
// of a public page, and every page has an accordion in its footer (#56).

import { cn } from "@alchemy/ui/lib/utils";
import { ChevronDown } from "lucide-react";
import { LazyMotion, type Transition, useReducedMotion } from "motion/react";
import {
	button as MotionButton,
	div as MotionDiv,
	section as MotionSection,
	span as MotionSpan,
} from "motion/react-m";
import {
	type ReactNode,
	useCallback,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";

export interface BouncyAccordionItem {
	/** Body revealed when the row opens. Without it the row has no panel. */
	description?: ReactNode;
	/** Dims the row and blocks its trigger. */
	disabled?: boolean;
	/** Icon shown before the title. Omitted when not set. */
	icon?: ReactNode;
	/** Unique key, used as the accordion's open value. */
	id: string;
	/** Text on the trigger row. */
	title: ReactNode;
}

export interface BouncyAccordionClassNames {
	chevron?: string;
	content?: string;
	description?: string;
	icon?: string;
	item?: string;
	root?: string;
	title?: string;
	trigger?: string;
}

export interface BouncyAccordionProps {
	className?: string;
	classNames?: BouncyAccordionClassNames;
	/** Lets the open item close when its trigger is pressed again. Default: true */
	collapsible?: boolean;
	/** Ids open at first. */
	defaultValue?: string | string[] | null;
	items: BouncyAccordionItem[];
	/** Several rows may be open at once. Default: false (one at a time). */
	multiple?: boolean;
	/** Called with the open ids after every change. */
	onValueChange?: (value: string[]) => void;
	/** Corner radius of each group of rows, in px. Default: 28 */
	radius?: number;
}

// Local springs keep the accordion's connected groups moving together while
// avoiding scale projection on text-heavy row contents.
const ROW_TRANSITION: Transition = {
	bounce: 0.38,
	duration: 0.55,
	type: "spring",
};
const CONTENT_OPEN_TRANSITION: Transition = {
	bounce: 0.32,
	duration: 0.58,
	type: "spring",
};
// The card, its panel and the rows below share this curve on close, so they
// bounce together instead of the next row overshooting into the closed card.
const CLOSE_TRANSITION: Transition = {
	bounce: 0.38,
	duration: 0.55,
	type: "spring",
};
const DESCRIPTION_TRANSITION: Transition = {
	duration: 0.18,
	ease: [0.23, 1, 0.32, 1],
};
const CHEVRON_TRANSITION: Transition = {
	bounce: 0.28,
	duration: 0.42,
	type: "spring",
};
const INSTANT: Transition = { duration: 0 };

/** The springs start to load this far before the accordion is on screen. */
const NEAR_SCREEN = "800px";

/** Resolves once `node` is near the screen. */
function nearScreen(node: Element | null): Promise<void> {
	return new Promise((resolve) => {
		if (!node) {
			resolve();
			return;
		}
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) {
					observer.disconnect();
					resolve();
				}
			},
			{ rootMargin: NEAR_SCREEN }
		);
		observer.observe(node);
	});
}

function toList(value: string | string[] | null | undefined): string[] {
	if (value === null || value === undefined) {
		return [];
	}
	return Array.isArray(value) ? value : [value];
}

/** The springs of one row: its move, and its card and panel resize. */
function rowTransitions(
	reduce: boolean | null,
	closing: boolean,
	open: boolean
): { content: Transition; row: Transition } {
	if (reduce) {
		return { content: INSTANT, row: INSTANT };
	}
	return {
		content: open ? CONTENT_OPEN_TRANSITION : CLOSE_TRANSITION,
		row: closing ? CLOSE_TRANSITION : ROW_TRANSITION,
	};
}

/**
 * Height of a row's panel. Closed at 1px, not 0: a layout animation scales
 * from the old size to the new one, and a 0px target has no finite scale.
 */
function panelHeightFor(
	item: BouncyAccordionItem,
	open: boolean,
	contentHeight: number
): number | "auto" {
	if (!item.description) {
		return 0;
	}
	return open ? contentHeight || "auto" : 1;
}

interface RowProps {
	classNames?: BouncyAccordionClassNames;
	closing: boolean;
	contentId: string;
	endsGroup: boolean;
	item: BouncyAccordionItem;
	onToggle: (id: string) => void;
	open: boolean;
	radius: number;
	reduce: boolean | null;
	separatedFromPrevious: boolean;
	/** The springs have loaded; until then rows open without moving. */
	springs: boolean;
	startsGroup: boolean;
	triggerId: string;
}

function BouncyAccordionRow({
	item,
	open,
	startsGroup,
	endsGroup,
	separatedFromPrevious,
	contentId,
	triggerId,
	reduce,
	closing,
	classNames,
	radius,
	springs,
	onToggle,
}: RowProps) {
	const contentRef = useRef<HTMLDivElement>(null);
	const [contentHeight, setContentHeight] = useState(0);

	useLayoutEffect(() => {
		const node = contentRef.current;
		if (!node) {
			return;
		}
		const updateHeight = () => setContentHeight(node.offsetHeight);
		updateHeight();
		const observer = new ResizeObserver(updateHeight);
		observer.observe(node);
		return () => observer.disconnect();
	}, []);

	const onClick = useCallback(() => onToggle(item.id), [onToggle, item.id]);

	const { content: contentTransition, row: rowTransition } = rowTransitions(
		reduce,
		closing,
		open
	);
	const panelHeight = panelHeightFor(item, open, contentHeight);

	return (
		<MotionDiv
			initial={false}
			layout="position"
			style={{ marginTop: separatedFromPrevious ? 12 : 0 }}
			transition={rowTransition}
		>
			<MotionDiv
				animate={{
					borderBottomLeftRadius: endsGroup ? radius : 0,
					borderBottomRightRadius: endsGroup ? radius : 0,
					borderTopLeftRadius: startsGroup ? radius : 0,
					borderTopRightRadius: startsGroup ? radius : 0,
				}}
				className={cn(
					"overflow-hidden bg-card text-card-foreground",
					item.disabled && "opacity-50",
					classNames?.item
				)}
				data-state={open ? "open" : "closed"}
				initial={false}
				// The card resizes with its panel, so its fill never snaps ahead of it.
				layout={!reduce}
				transition={
					reduce ? INSTANT : { ...ROW_TRANSITION, layout: contentTransition }
				}
			>
				<MotionButton
					aria-controls={contentId}
					aria-expanded={open}
					className={cn(
						"flex min-h-[54px] w-full items-center gap-4 px-5 text-left outline-none transition-colors",
						"focus-visible:bg-muted/25 disabled:pointer-events-none",
						classNames?.trigger
					)}
					disabled={item.disabled}
					id={triggerId}
					// Counter-scales the header while the card resizes.
					layout={!reduce}
					onClick={onClick}
					transition={reduce ? INSTANT : { layout: contentTransition }}
					type="button"
				>
					{item.icon ? (
						<span
							className={cn(
								"grid size-7 shrink-0 place-items-center text-muted-foreground",
								classNames?.icon
							)}
						>
							{item.icon}
						</span>
					) : null}
					<span
						className={cn(
							"min-w-0 flex-1 truncate font-medium text-base text-foreground",
							classNames?.title
						)}
					>
						{item.title}
					</span>
					<MotionSpan
						animate={{ rotate: open ? 180 : 0 }}
						aria-hidden
						className={cn(
							"grid size-6 shrink-0 place-items-center text-muted-foreground",
							classNames?.chevron
						)}
						transition={reduce ? INSTANT : CHEVRON_TRANSITION}
					>
						<ChevronDown className="size-4" />
					</MotionSpan>
				</MotionButton>

				<MotionSection
					aria-hidden={!open}
					aria-labelledby={triggerId}
					className={cn("overflow-hidden", classNames?.content)}
					id={contentId}
					inert={!open}
					initial={false}
					layout={!reduce}
					style={{ height: panelHeight, originY: 0 }}
					transition={contentTransition}
				>
					<MotionDiv
						animate={{ opacity: open ? 1 : 0 }}
						className={cn("px-5 pb-5", open && !springs && "opacity-100!")}
						// Counter-scales the text so it stays sharp.
						layout={!reduce}
						ref={contentRef}
						transition={
							reduce
								? INSTANT
								: { ...DESCRIPTION_TRANSITION, layout: contentTransition }
						}
					>
						<div
							className={cn(
								"text-muted-foreground text-sm leading-6",
								classNames?.description
							)}
						>
							{item.description}
						</div>
					</MotionDiv>
				</MotionSection>
			</MotionDiv>
		</MotionDiv>
	);
}

/**
 * Rows that spring apart as they open: an open row becomes its own rounded
 * card, the closed rows around it stay joined. One row open at a time unless
 * `multiple`. Every answer stays in the page (hidden while closed), so search
 * engines and the browser's find still see it.
 */
export function BouncyAccordion({
	items,
	defaultValue = null,
	onValueChange,
	collapsible = true,
	multiple = false,
	radius = 28,
	className,
	classNames,
}: BouncyAccordionProps) {
	const reduce = useReducedMotion();
	const baseId = useId();
	const rootRef = useRef<HTMLDivElement>(null);
	const [springs, setSprings] = useState(false);
	const loadSprings = useCallback(async () => {
		await nearScreen(rootRef.current);
		const { springFeatures } = await import("@alchemy/ui/lib/spring-features");
		setSprings(true);
		return springFeatures;
	}, []);
	const [openIds, setOpenIds] = useState<string[]>(() => toList(defaultValue));
	// The rows that closed in the latest change, tracked during render so the
	// rows that move because of them pick the close curve in the same commit.
	const [previous, setPrevious] = useState(openIds);
	const [closed, setClosed] = useState<string[]>([]);
	if (previous !== openIds) {
		setPrevious(openIds);
		setClosed(previous.filter((id) => !openIds.includes(id)));
	}
	const isOpen = (index: number) => {
		const item = items[index];
		return item ? openIds.includes(item.id) : false;
	};
	const closedIndexes = closed
		.map((id) => items.findIndex((item) => item.id === id))
		.filter((index) => index !== -1);
	const firstClosed = closedIndexes.length ? Math.min(...closedIndexes) : -1;

	const toggle = useCallback(
		(id: string) => {
			let next: string[];
			if (openIds.includes(id)) {
				if (!collapsible) {
					return;
				}
				next = openIds.filter((open) => open !== id);
			} else {
				next = multiple ? [...openIds, id] : [id];
			}
			setOpenIds(next);
			onValueChange?.(next);
		},
		[openIds, collapsible, multiple, onValueChange]
	);

	return (
		<div className={cn("w-full", className, classNames?.root)} ref={rootRef}>
			<LazyMotion features={loadSprings}>
				{items.map((item, index) => {
					const open = isOpen(index);
					const startsGroup = open || index === 0 || isOpen(index - 1);
					const endsGroup =
						open || index === items.length - 1 || isOpen(index + 1);
					return (
						<BouncyAccordionRow
							classNames={classNames}
							// Rows at or below a closing item move with it, on its curve.
							closing={firstClosed !== -1 && index >= firstClosed}
							contentId={`${baseId}-${index}-content`}
							endsGroup={endsGroup}
							item={item}
							key={item.id}
							onToggle={toggle}
							open={open}
							radius={radius}
							reduce={reduce}
							separatedFromPrevious={index > 0 && (open || isOpen(index - 1))}
							springs={springs}
							startsGroup={startsGroup}
							triggerId={`${baseId}-${index}-trigger`}
						/>
					);
				})}
			</LazyMotion>
		</div>
	);
}
