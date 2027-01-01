import { PHONE_QUERY } from "@alchemy/ui/hooks/use-mobile";

/*
 * Touch for the menus, popovers and selects that open as a bottom card on a
 * phone (phone-drawers.css). A list longer than half the screen opens at half
 * and is pulled up to nearly the full height; every card is pulled down to
 * close. Base UI still runs the popups, so this only listens to the finger.
 */

/** A text field: it brings up the keyboard, so its drawer grows to full. */
export const TEXT_FIELD =
	"textarea, [contenteditable]:not([contenteditable=false]), input:not([readonly], [type=checkbox], [type=radio], [type=range], [type=file], [type=button], [type=submit], [type=color])";

/** The share of the screen a drawer opens at, and the most it grows to. */
export const HALF = 0.5;
const FULL = 0.94;
/** Pixels per millisecond that make a release a flick. */
const FLICK = 0.5;
/** The handle's height on a card that grows, from its top edge. */
const HANDLE = 28;
const WHEEL = 6;
const SCROLLS = /auto|scroll/;
/** A finger that rested this long before it let go did not flick. */
const HELD_MS = 80;

interface Drag {
	full: boolean;
	height: number;
	lastAt: number;
	lastY: number;
	max: number;
	mode: "ignored" | "moving" | "undecided";
	scroller: Element;
	speed: number;
	startX: number;
	startY: number;
	tall: boolean;
}

/** The nearest element around `from` that scrolls up and down, up to `root`. */
function scrollerOf(from: Element, root: Element): Element {
	let node: Element | null = from;
	while (node && node !== root) {
		if (
			node.scrollHeight > node.clientHeight &&
			SCROLLS.test(getComputedStyle(node).overflowY)
		) {
			return node;
		}
		node = node.parentElement;
	}
	return root;
}

/** Taller than it may be at half height, so it has something to grow for. */
function isTall(popup: HTMLElement): boolean {
	return (
		popup.scrollHeight > popup.clientHeight + 1 ||
		popup.offsetHeight > window.innerHeight * HALF + 1
	);
}

function startDrag(popup: HTMLElement, event: TouchEvent): Drag | null {
	const [touch] = event.touches;
	const target = event.target as Element;
	if (!touch || event.touches.length > 1 || target.matches("[type=range]")) {
		return null;
	}
	return {
		full: popup.hasAttribute("data-full"),
		height: popup.offsetHeight,
		lastAt: event.timeStamp,
		lastY: touch.clientY,
		max: Math.min(
			window.innerHeight * FULL,
			popup.scrollHeight + popup.offsetHeight - popup.clientHeight
		),
		mode: "undecided",
		scroller: scrollerOf(target, popup),
		speed: 0,
		startX: touch.clientX,
		startY: touch.clientY,
		tall: isTall(popup),
	};
}

/** Whether the finger moves the card, or its content scrolls by itself. */
function decide(drag: Drag, dx: number, dy: number): Drag["mode"] {
	if (Math.abs(dx) > Math.abs(dy) || drag.scroller.scrollTop > 0) {
		return "ignored";
	}
	if (dy < 0) {
		return drag.tall && !drag.full ? "moving" : "ignored";
	}
	return "moving";
}

/** Where a released card comes to rest. */
function restOf(drag: Drag, dy: number): "closed" | "full" | "half" {
	const half = Math.min(drag.height, window.innerHeight * HALF);
	const size = drag.height - dy;
	if (drag.full && drag.tall) {
		if (size < half / 2) {
			return "closed";
		}
		return drag.speed > FLICK || size < (half + drag.max) / 2 ? "half" : "full";
	}
	if (drag.speed > FLICK || size < half / 2) {
		return "closed";
	}
	const up = drag.speed < -FLICK || size > (half + drag.max) / 2;
	return drag.tall && up ? "full" : "half";
}

/**
 * Ref for a popup's positioner (data-phone-drawer="positioner"). From md up
 * it does nothing.
 */
export function phonePopup(positioner: HTMLElement | null) {
	const popup = positioner?.querySelector<HTMLElement>(
		'[data-phone-drawer="popup"]'
	);
	if (!(positioner && popup && window.matchMedia(PHONE_QUERY).matches)) {
		return;
	}
	const stop = new AbortController();
	const { signal } = stop;
	let drag: Drag | null = null;

	const setFull = (full: boolean) => {
		if (full !== popup.hasAttribute("data-full")) {
			popup.toggleAttribute("data-full", full);
			if (!full) {
				popup.scrollTop = 0;
			}
		}
	};
	const settle = () => {
		popup.style.removeProperty("transition");
		popup.style.removeProperty("max-height");
		popup.style.removeProperty("translate");
	};
	const close = () => {
		popup.style.removeProperty("transition");
		popup.style.translate = "0 calc(100% + 1rem)";
		// The one way out that menus, selects and popovers share; it closes the
		// topmost only and hands focus back to the trigger.
		popup.dispatchEvent(
			new KeyboardEvent("keydown", {
				bubbles: true,
				cancelable: true,
				key: "Escape",
			})
		);
	};

	const follow = (at: Drag, dy: number) => {
		const half = Math.min(at.height, window.innerHeight * HALF);
		const size = at.height - dy;
		popup.style.transition = "none";
		popup.style.maxHeight = `${Math.max(half, Math.min(at.max, size))}px`;
		popup.style.translate = `0 ${Math.max(0, half - size)}px`;
	};

	popup.addEventListener(
		"touchstart",
		(event) => {
			drag = startDrag(popup, event);
		},
		{ passive: true, signal }
	);
	popup.addEventListener(
		"touchmove",
		(event) => {
			const [touch] = event.touches;
			if (!(drag && touch)) {
				return;
			}
			const dy = touch.clientY - drag.startY;
			if (drag.mode === "undecided") {
				drag.mode = decide(drag, touch.clientX - drag.startX, dy);
			}
			if (drag.mode !== "moving") {
				return;
			}
			if (event.cancelable) {
				event.preventDefault();
			}
			const passed = Math.max(1, event.timeStamp - drag.lastAt);
			drag.speed = (touch.clientY - drag.lastY) / passed;
			drag.lastAt = event.timeStamp;
			drag.lastY = touch.clientY;
			follow(drag, dy);
		},
		{ passive: false, signal }
	);
	popup.addEventListener(
		"touchend",
		(event) => {
			const done = drag;
			drag = null;
			if (!done) {
				return;
			}
			if (done.mode === "moving") {
				if (event.timeStamp - done.lastAt > HELD_MS) {
					done.speed = 0;
				}
				const rest = restOf(done, done.lastY - done.startY);
				if (rest === "closed") {
					close();
					return;
				}
				setFull(rest === "full");
				settle();
				return;
			}
			const onHandle = done.startY - popup.getBoundingClientRect().top < HANDLE;
			if (done.mode === "undecided" && done.tall && onHandle) {
				event.preventDefault();
				setFull(!done.full);
			}
		},
		{ passive: false, signal }
	);
	popup.addEventListener(
		"touchcancel",
		() => {
			drag = null;
			settle();
		},
		{ signal }
	);
	popup.addEventListener(
		"wheel",
		(event) => {
			if (event.deltaY > WHEEL && isTall(popup)) {
				setFull(true);
			}
		},
		{ passive: true, signal }
	);
	popup.addEventListener(
		"focusin",
		(event) => {
			if ((event.target as Element).matches(TEXT_FIELD)) {
				setFull(true);
			}
		},
		{ signal }
	);

	// A held finger opens a menu under itself: letting go picks nothing.
	let pressed = false;
	const letGo = (event: MouseEvent) => {
		if (!pressed && event.detail > 0) {
			event.preventDefault();
			event.stopPropagation();
		}
	};
	const early = { capture: true, signal };
	positioner.addEventListener(
		"pointerdown",
		() => {
			pressed = true;
		},
		early
	);
	positioner.addEventListener("mouseup", letGo, early);
	positioner.addEventListener("click", letGo, early);

	// The handle shows on a card that grows; a short menu stays as it is.
	const mark = () => {
		if (!popup.hasAttribute("data-full")) {
			popup.toggleAttribute("data-tall", isTall(popup));
		}
	};
	const sizes = new ResizeObserver(mark);
	sizes.observe(popup);
	mark();

	// A select stays in the page while it is shut; each visit starts at half.
	const visits = new MutationObserver(() => {
		if (popup.hasAttribute("data-open")) {
			popup.removeAttribute("data-full");
			settle();
			mark();
		}
	});
	visits.observe(popup, { attributeFilter: ["data-open"] });

	// The card stands on the phone's keyboard, not under it.
	const screen = window.visualViewport;
	const lift = () => {
		const covered = screen
			? window.innerHeight - screen.height - screen.offsetTop
			: 0;
		positioner.style.setProperty(
			"--drawer-keyboard-inset",
			`${Math.max(0, Math.round(covered))}px`
		);
	};
	screen?.addEventListener("resize", lift, { signal });
	screen?.addEventListener("scroll", lift, { signal });

	return () => {
		stop.abort();
		sizes.disconnect();
		visits.disconnect();
	};
}
