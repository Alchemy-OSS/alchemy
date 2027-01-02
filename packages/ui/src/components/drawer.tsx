"use client";

import { Button } from "@alchemy/ui/components/button";
import { HALF, TEXT_FIELD } from "@alchemy/ui/lib/phone-popup";
import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer";
import { cn } from "cn";
import { XIcon } from "lucide-react";
import {
	createContext,
	type FocusEvent,
	type MouseEvent,
	use,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	type WheelEvent,
} from "react";

/*
 * The phone's bottom drawer. Below `md` the shared dialog and alert dialog
 * open as this drawer (menus, popovers and selects take the same shape in
 * phone-drawers.css). It floats as a card like the shared sheet: held off
 * the left, right and bottom edges by an 8px gap and clear of the home bar,
 * all four corners rounded. It opens at half the screen at most and is pulled
 * up to nearly all of it. At half a drag moves the card; at full height its
 * body scrolls, and a pull down from the top brings it back to half, then
 * closes it. A tap on the handle switches heights, and a text field that
 * gets focus makes it full, above the phone keyboard. Content that fits in
 * half the screen keeps its own height. The close button, a dialog's header
 * and its footer stay pinned at both heights. One that was open when the
 * window grew past `md` stays a drawer, no wider than a large phone.
 *
 * Base UI measures the popup and runs the finger, so the popup itself is a
 * clear box of the full height; the card stands on its bottom edge and takes
 * the part that shows. That keeps its rounded foot and its footer on screen.
 */

const SNAP_POINTS = [HALF, 1];

/** How long the phone buzzes when the card takes its other height. */
const BUZZ_MS = 8;

interface DrawerSize {
	full: boolean;
	/** Set by the card: whether its content needs more than half. */
	growable: { current: boolean };
	setFull: (full: boolean) => void;
}

const DrawerSizeContext = createContext<DrawerSize>({
	full: false,
	growable: { current: false },
	setFull: () => undefined,
});

/** Off screen by the card's own height plus the gap under it. */
const HIDDEN =
	"data-ending-style:[translate:0_calc(var(--drawer-rest)_+_var(--drawer-gap)_+_env(safe-area-inset-bottom))] data-starting-style:[translate:0_calc(var(--drawer-rest)_+_var(--drawer-gap)_+_env(safe-area-inset-bottom))]";

/**
 * The measured box. `--drawer-rest` is the card's height when nobody touches
 * it, `--drawer-shift` how far the finger has it below the full height. Past
 * half the whole box moves down instead of getting smaller.
 */
const BOX =
	"group/drawer pointer-events-none relative grid max-h-[min(94dvh,calc(100dvh-var(--drawer-keyboard-inset,0px)-2*var(--drawer-gap)-env(safe-area-inset-top)))] w-full grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] outline-none md:max-w-xl transition-[translate] duration-400 ease-smooth [--drawer-half:min(100%,50dvh)] [--drawer-rest:var(--drawer-half)] [--drawer-shift:calc(var(--drawer-snap-point-offset,0px)_+_var(--drawer-swipe-movement-y,0px))] data-full:[--drawer-rest:100%] data-swiping:select-none data-swiping:[translate:0_max(0px,calc(var(--drawer-shift)_-_100%_+_var(--drawer-half)))] data-ending-style:duration-[calc(var(--drawer-swipe-strength,1)*350ms)] data-swiping:duration-0 motion-reduce:transition-none";

const CARD =
	"pointer-events-auto relative col-start-1 row-start-1 flex h-(--drawer-rest) w-full flex-col self-end overflow-hidden rounded-xl border bg-popover bg-clip-padding text-popover-foreground text-sm shadow-2xl transition-[height] duration-400 ease-smooth group-data-swiping/drawer:h-[max(var(--drawer-half),calc(100%_-_var(--drawer-shift)))] group-data-starting-style/drawer:duration-0 group-data-swiping/drawer:duration-0 motion-reduce:transition-none";

/**
 * The dimmer fades with the finger while a short card is pulled down. Between
 * the two heights of a tall one (`data-steady`) it stays as it is.
 */
function DrawerOverlay({
	className,
	...props
}: DrawerPrimitive.Backdrop.Props) {
	return (
		<DrawerPrimitive.Backdrop
			className={cn(
				"fixed inset-0 z-50 bg-black/10 opacity-[calc(1-var(--drawer-swipe-progress,0))] transition-opacity duration-400 ease-smooth data-ending-style:opacity-0 data-starting-style:opacity-0 data-steady:not-data-ending-style:not-data-starting-style:opacity-100 data-ending-style:duration-[calc(var(--drawer-swipe-strength,1)*350ms)] data-swiping:duration-0 supports-backdrop-filter:backdrop-blur-xs motion-reduce:transition-none",
				className
			)}
			data-slot="drawer-overlay"
			{...props}
		/>
	);
}

const HANDLE_BAR = "h-1 w-9 rounded-full bg-muted-foreground/30";

/** The bar at the top; on a card with two heights it is a button. */
function DrawerHandle({ growable }: { growable: boolean }) {
	const { full, setFull } = use(DrawerSizeContext);
	const onClick = useCallback(
		(event: MouseEvent) => {
			event.stopPropagation();
			setFull(!full);
		},
		[full, setFull]
	);
	if (!growable) {
		return (
			<div
				aria-hidden
				className="flex h-6 shrink-0 items-center justify-center"
				data-slot="drawer-handle"
			>
				<span className={HANDLE_BAR} />
			</div>
		);
	}
	return (
		<button
			aria-expanded={full}
			aria-label={full ? "Make smaller" : "Make taller"}
			className="mx-auto flex h-6 w-32 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
			data-slot="drawer-handle"
			onClick={onClick}
			type="button"
		>
			<span className={HANDLE_BAR} />
		</button>
	);
}

/** Watches whether the content needs more than half of the screen. */
function useGrowable() {
	const { growable: latest } = use(DrawerSizeContext);
	const [growable, setGrowable] = useState(false);
	const cardRef = useCallback(
		(card: HTMLElement | null) => {
			const box = card?.parentElement;
			if (!box) {
				return;
			}
			const measure = () => {
				const next = box.offsetHeight > window.innerHeight * HALF + 1;
				latest.current = next;
				setGrowable(next);
			};
			measure();
			const sizes = new ResizeObserver(measure);
			sizes.observe(box);
			return () => sizes.disconnect();
		},
		[latest]
	);
	return { cardRef, growable };
}

/**
 * The card and its scrolling body. `className` and `data-*` go to the body,
 * which takes over the role of the desktop popup's box; Base UI props (focus
 * targets, handlers) go to the popup.
 */
function DrawerCard({
	bodyClassName,
	bodyProps,
	children,
	showCloseButton = true,
	...props
}: Omit<DrawerPrimitive.Popup.Props, "className"> & {
	bodyClassName?: string;
	bodyProps?: Record<string, string | undefined>;
	showCloseButton?: boolean;
}) {
	const { full, setFull } = use(DrawerSizeContext);
	const { cardRef, growable } = useGrowable();
	const bodyRef = useRef<HTMLDivElement>(null);
	const atHalf = growable && !full;

	// Half shows the start of the content: it does not scroll there.
	useEffect(() => {
		if (atHalf) {
			bodyRef.current?.scrollTo({ top: 0 });
		}
	}, [atHalf]);

	const onFocus = useCallback(
		({ currentTarget, target }: FocusEvent<HTMLElement>) => {
			// React also reports focus in a popup opened from this card.
			if (!currentTarget.contains(target)) {
				return;
			}
			// The keyboard takes half of the screen, so the card takes the rest.
			// Someone who tabs through a tall card needs all of it as well.
			const tabbed =
				target.matches(":focus-visible") &&
				bodyRef.current?.contains(target) === true;
			if (target.matches(TEXT_FIELD) || tabbed) {
				setFull(true);
			}
		},
		[setFull]
	);
	const onWheel = useCallback(
		(event: WheelEvent) => {
			const inside = event.currentTarget.contains(event.target as Node);
			if (atHalf && inside && event.deltaY > 0) {
				setFull(true);
			}
		},
		[atHalf, setFull]
	);

	return (
		<DrawerPrimitive.Portal>
			<DrawerOverlay data-steady={growable ? "" : undefined} />
			<DrawerPrimitive.VirtualKeyboardProvider>
				<DrawerPrimitive.Viewport
					className="fixed inset-0 z-50 flex items-end justify-center px-(--drawer-gap) pb-[calc(var(--drawer-gap)+env(safe-area-inset-bottom)+var(--drawer-keyboard-inset,0px))] [--drawer-gap:0.5rem]"
					data-slot="drawer-viewport"
				>
					<DrawerPrimitive.Popup
						className={cn(BOX, HIDDEN)}
						data-full={full ? "" : undefined}
						data-slot="drawer-popup"
						onFocus={onFocus}
						onWheel={onWheel}
						{...props}
					>
						<div className={CARD} data-slot="drawer-card" ref={cardRef}>
							<DrawerHandle growable={growable} />
							<DrawerPrimitive.Content
								className={cn(
									"grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] gap-4 overflow-y-auto overscroll-contain p-5 pt-1",
									bodyClassName,
									"max-h-none! w-auto! max-w-none!",
									atHalf && "overflow-y-hidden!"
								)}
								data-drawer-body={atHalf ? "half" : "full"}
								ref={bodyRef}
								{...bodyProps}
							>
								{children}
							</DrawerPrimitive.Content>
							{showCloseButton ? (
								<DrawerPrimitive.Close
									data-slot="drawer-close"
									render={
										<Button
											className="absolute top-2 right-2 z-20"
											size="icon-sm"
											variant="ghost"
										/>
									}
								>
									<XIcon />
									<span className="sr-only">Close</span>
								</DrawerPrimitive.Close>
							) : null}
						</div>
					</DrawerPrimitive.Popup>
				</DrawerPrimitive.Viewport>
			</DrawerPrimitive.VirtualKeyboardProvider>
		</DrawerPrimitive.Portal>
	);
}

/** A string class name; Base UI's state function form has no state here. */
function classOf(className: unknown): string | undefined {
	return typeof className === "string" ? className : undefined;
}

/**
 * A drawer root for a component whose desktop root is a dialog root. The
 * dialog parts (trigger, close, title, description) work inside it
 * unchanged: Base UI's drawer is built on the same dialog context.
 */
function DrawerRoot({
	onOpenChangeComplete,
	...props
}: DrawerPrimitive.Root.Props) {
	const [full, setFull] = useState(false);
	const growable = useRef(false);
	const size = useMemo<DrawerSize>(() => ({ full, growable, setFull }), [full]);

	const onSnapPointChange = useCallback<
		NonNullable<DrawerPrimitive.Root.Props["onSnapPointChange"]>
	>(
		(point, { reason }) => {
			// Closing keeps the height it has; only the finger picks another one.
			if (reason !== "swipe" || point === null) {
				return;
			}
			const next = point === 1 && growable.current;
			// A tap ends as a swipe to the height the card already has. It must not
			// undo what the same tap did, such as growing for the field it focused.
			if (next === full) {
				return;
			}
			navigator.vibrate?.(BUZZ_MS);
			setFull(next);
		},
		[full]
	);
	const onComplete = useCallback(
		(open: boolean) => {
			// The next visit starts at half again.
			if (!open) {
				setFull(false);
			}
			onOpenChangeComplete?.(open);
		},
		[onOpenChangeComplete]
	);

	return (
		<DrawerSizeContext value={size}>
			<DrawerPrimitive.Root
				{...props}
				onOpenChangeComplete={onComplete}
				onSnapPointChange={onSnapPointChange}
				snapPoint={full ? 1 : HALF}
				snapPoints={SNAP_POINTS}
				snapToSequentialPoints
			/>
		</DrawerSizeContext>
	);
}

export { classOf, DrawerCard, DrawerOverlay, DrawerRoot };
