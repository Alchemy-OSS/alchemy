import { PHONE_QUERY } from "@alchemy/ui/hooks/use-mobile";

/*
 * Touch gestures of the phone layout. Each repeats something a visible button
 * does, and from md up they do nothing. Tabs that slide are in tab-slide.ts.
 */

/** The sides of the screen belong to the phone's own Back gesture, in px. */
export const SCREEN_EDGE = 24;
/** The speed is measured over the last moves of the finger, in ms. */
const RECENT = 100;
/** A finger that stood still this long before it let go is no flick, in ms. */
const PAUSE = 80;
const HOLD_MS = 450;
const HOLD_SLOP = 10;
const BUZZ_MS = 12;
const SCROLLS = /auto|scroll/;
/** What a finger works by itself, such as a slider. */
const OWN =
	"input, textarea, select, canvas, iframe, [contenteditable='true'], [role='slider']";

export function onPhone(): boolean {
	return window.matchMedia(PHONE_QUERY).matches;
}

/** Whether an element scrolls by itself: to the side, or up and down. */
function scrollsIn(el: Element, axis: "x" | "y"): boolean {
	const style = getComputedStyle(el);
	return axis === "x"
		? el.scrollWidth > el.clientWidth + 1 && SCROLLS.test(style.overflowX)
		: el.scrollHeight > el.clientHeight + 1 && SCROLLS.test(style.overflowY);
}

/** The closest element that scrolls by itself, from `from` up. */
export function scrollerOf(
	from: Element | null | undefined,
	axis: "x" | "y"
): Element | null {
	let el = from ?? null;
	while (el && !scrollsIn(el, axis)) {
		el = el.parentElement;
	}
	return el;
}

/** Whether what is under the finger moves to the side by itself. */
export function movesSideways(from: Element, root: Element): boolean {
	let el: Element | null = from;
	for (; el && el !== root; el = el.parentElement) {
		if (
			el.matches(OWN) ||
			getComputedStyle(el).touchAction === "none" ||
			scrollsIn(el, "x")
		) {
			return true;
		}
	}
	return false;
}

/** Where a finger was to the side, and when. */
export interface Move {
	at: number;
	x: number;
}

/** The last moves of a finger with one more. A busy phone reports few moves. */
export function addMove(moves: readonly Move[], move: Move): Move[] {
	const late = moves.filter(({ at }) => move.at - at < RECENT);
	return [...(late.length > 0 ? late : moves.slice(-1)), move];
}

/** Speed to the side of a finger that lets go at `at`, in px per ms. */
export function speedOf(moves: readonly Move[], at: number): number {
	const [first] = moves;
	const last = moves.at(-1);
	if (!(first && last) || at - last.at > PAUSE) {
		return 0;
	}
	return (last.x - first.x) / Math.max(1, last.at - first.at);
}

/** Ref for a row with a three-dots menu: holding the row opens that menu. */
export function holdForMenu(row: HTMLElement | null) {
	if (!row) {
		return;
	}
	const stop = new AbortController();
	const { signal } = stop;
	let timer = 0;
	let held = false;
	let from = { x: 0, y: 0 };
	const cancel = () => window.clearTimeout(timer);
	row.addEventListener(
		"touchstart",
		(event) => {
			cancel();
			held = false;
			const trigger = row.querySelector<HTMLButtonElement>(
				"[aria-haspopup=menu]"
			);
			const [touch] = event.touches;
			if (event.touches.length > 1 || !(touch && trigger && onPhone())) {
				return;
			}
			from = { x: touch.clientX, y: touch.clientY };
			timer = window.setTimeout(() => {
				if (!trigger.disabled) {
					held = true;
					// A context menu around the list waits for a hold as well.
					row.dispatchEvent(new Event("touchcancel", { bubbles: true }));
					navigator.vibrate?.(BUZZ_MS);
					trigger.click();
				}
			}, HOLD_MS);
		},
		{ passive: true, signal }
	);
	row.addEventListener(
		"touchmove",
		(event) => {
			const [touch] = event.touches;
			if (
				!touch ||
				Math.hypot(touch.clientX - from.x, touch.clientY - from.y) > HOLD_SLOP
			) {
				cancel();
			}
		},
		{ passive: true, signal }
	);
	row.addEventListener(
		"touchend",
		(event) => {
			cancel();
			// Letting go after the hold is not a tap on what lies under it.
			if (held) {
				event.preventDefault();
			}
		},
		{ passive: false, signal }
	);
	row.addEventListener("touchcancel", cancel, { signal });
	// A hold is also how a phone opens its own menu or starts to drag a row.
	const keep = (event: Event) => {
		if (held) {
			event.preventDefault();
			event.stopPropagation();
		}
	};
	row.addEventListener("contextmenu", keep, { signal });
	row.addEventListener("dragstart", keep, { signal });
	return () => {
		cancel();
		stop.abort();
	};
}
