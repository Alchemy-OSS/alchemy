import { PHONE_QUERY } from "@alchemy/ui/hooks/use-mobile";

/*
 * Touch gestures of the phone layout, as refs for the element they belong to.
 * Each repeats something a visible button does. From md up they do nothing.
 */

/** The screen's sides belong to the phone's own Back gesture. */
const EDGE = 24;
const SWIPE_DISTANCE = 70;
const SWIPE_MS = 700;
const HOLD_MS = 450;
const HOLD_SLOP = 10;
const BUZZ_MS = 12;
const SCROLLS = /auto|scroll/;

function onPhone(): boolean {
	return window.matchMedia(PHONE_QUERY).matches;
}

/** Inside something that scrolls sideways by itself, or a slider. */
function movesSideways(from: Element, root: Element): boolean {
	let node: Element | null = from;
	while (node && node !== root) {
		if (
			node.matches("input, textarea, [role=slider]") ||
			(node.scrollWidth > node.clientWidth &&
				SCROLLS.test(getComputedStyle(node).overflowX))
		) {
			return true;
		}
		node = node.parentElement;
	}
	return false;
}

/** Presses the tab before or after the chosen one. */
function stepTab(root: Element, step: -1 | 1): void {
	const list = root.querySelector("[role=tablist]");
	const tabs = [
		...(list?.querySelectorAll<HTMLElement>(
			"[role=tab]:not([aria-disabled=true], [disabled])"
		) ?? []),
	];
	const at = tabs.findIndex((tab) => tab.ariaSelected === "true");
	if (at >= 0) {
		tabs[at + step]?.click();
	}
}

/** Ref for a tabs root: a flick to the side goes to the next tab. */
export function swipeTabs(root: HTMLElement | null) {
	if (!root) {
		return;
	}
	const stop = new AbortController();
	const listen = { passive: true, signal: stop.signal };
	let from: { at: number; x: number; y: number } | null = null;
	root.addEventListener(
		"touchstart",
		(event) => {
			const [touch] = event.touches;
			const inside =
				touch.clientX > EDGE && touch.clientX < window.innerWidth - EDGE;
			from =
				event.touches.length === 1 &&
				inside &&
				onPhone() &&
				!movesSideways(event.target as Element, root)
					? { at: event.timeStamp, x: touch.clientX, y: touch.clientY }
					: null;
		},
		listen
	);
	root.addEventListener(
		"touchend",
		(event) => {
			const start = from;
			from = null;
			if (!start || event.timeStamp - start.at > SWIPE_MS) {
				return;
			}
			const [touch] = event.changedTouches;
			const dx = touch.clientX - start.x;
			const dy = touch.clientY - start.y;
			if (Math.abs(dx) > SWIPE_DISTANCE && Math.abs(dx) > 2 * Math.abs(dy)) {
				stepTab(root, dx < 0 ? 1 : -1);
			}
		},
		listen
	);
	root.addEventListener(
		"touchcancel",
		() => {
			from = null;
		},
		listen
	);
	return () => stop.abort();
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
			if (event.touches.length > 1 || !(trigger && onPhone())) {
				return;
			}
			const [touch] = event.touches;
			from = { x: touch.clientX, y: touch.clientY };
			timer = window.setTimeout(() => {
				if (!trigger.disabled) {
					held = true;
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
			const moved = Math.hypot(touch.clientX - from.x, touch.clientY - from.y);
			if (moved > HOLD_SLOP) {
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
	// The phone's own menu for the text or link under the finger.
	row.addEventListener(
		"contextmenu",
		(event) => {
			if (held) {
				event.preventDefault();
			}
		},
		{ signal }
	);
	return () => {
		cancel();
		stop.abort();
	};
}
