import {
	between,
	markStyle,
	mix,
	type Place,
	pressed,
	px,
} from "@alchemy/ui/lib/tab-mark";
import {
	addMove,
	type Move,
	movesSideways,
	SCREEN_EDGE,
	scrollerOf,
	speedOf,
} from "@alchemy/ui/lib/touch";

/*
 * Tabs that slide on a phone. The content and the mark on the active tab
 * follow the finger, and a tap slides the same way. Places are measured, so
 * tabs may have any width and their bar may scroll to the side. At rest
 * nothing is left on the page: no transform, no clip, no second pane.
 *
 * Markup (components/tab-slide.tsx has the parts):
 *   bar    position: relative. Holds the tabs, each with data-tab="<tab>",
 *          and the mark as a direct child (position: absolute). While things
 *          move the bar has data-sliding: show the mark then, and take the
 *          active tab's own background away. Tabs may wrap into more rows:
 *          the mark's CSS is for the first row, the rest is added as margin.
 *   frame  Given to attach(). On phones: touch-action: pan-y pinch-zoom, and
 *          negative side margins with equal padding, so a pane leaves at the
 *          edge of the screen or card. Its scroll-margin-top stays on screen
 *          above the content after a change from a scrolled page.
 *   track  The frame's only child.
 *   panes  Children of the track with data-pane="<tab>". Only the open one is
 *          on the page, and while it moves the one beside it.
 */

const MS = 320;
const EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
/** How far a finger moves before its direction is read, in px. */
const SLOP = 8;
/** From this speed a finger that lets go turns the page, in px per ms. */
const FLICK = 0.3;
/** At the first and last tab the content moves this much less. */
const GIVE = 4;

interface Drag {
	/** Height of the content when it started to move. */
	base: number;
	moved: number;
	moving: boolean;
	/** The frame's own padding, which a pane's height does not have. */
	pad: number;
	recent: Move[];
	/** Where the bar stood when it started to scroll along. */
	scrolled: number | null;
	start: number;
	stop: AbortController;
	x: number;
	y: number;
}

export interface TabSlideParts {
	/** Puts this tab's pane on the page beside the open one; null takes it off. */
	beside: (tab: string | null) => void;
	/** False from tablet width up: a tab then opens at once. */
	enabled: () => boolean;
	mark: () => HTMLElement | null;
	/** Opens `next` and keeps the pane of `old`, both before it returns. */
	open: (next: string, old: string | null) => void;
	tab: () => string;
	tabs: () => readonly string[];
}

const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function createTabSlide(parts: TabSlideParts) {
	let frame: HTMLElement | null = null;
	let running: Animation[] = [];
	let lifted = false;
	/** The pane beside the open one while a finger moves it. */
	let next: string | null = null;
	/** A finger moves the content now, so the browser may not scroll with it. */
	let held = false;

	const track = () => frame?.firstElementChild as HTMLElement;
	const width = () => frame?.clientWidth || 1;
	const pane = (tab: string) =>
		[...track().children].find(
			(el): el is HTMLElement => (el as HTMLElement).dataset.pane === tab
		);

	/** Where a tab is inside its bar. */
	function placeOf(tab: string | undefined): Place | null {
		const bar = parts.mark()?.parentElement;
		const first = bar?.querySelector("[data-tab]");
		const el =
			bar && tab !== undefined
				? bar.querySelector(`[data-tab="${CSS.escape(tab)}"]`)
				: null;
		if (!(bar && first && el)) {
			return null;
		}
		const box = bar.getBoundingClientRect();
		const at = el.getBoundingClientRect();
		return {
			left: at.left - box.left - bar.clientLeft + bar.scrollLeft,
			row: at.top - first.getBoundingClientRect().top,
			width: at.width,
		};
	}

	/** The tab on the side the content is moved away from. */
	function toward(x: number): string | undefined {
		const tabs = parts.tabs();
		return tabs[tabs.indexOf(parts.tab()) - Math.sign(x)];
	}

	/** Where the mark is while the content is moved by `x`. */
	function markAt(x: number): Place | null {
		const here = placeOf(parts.tab());
		if (!here) {
			return null;
		}
		const share = Math.min(1, Math.abs(x) / width());
		const there = placeOf(toward(x));
		return there ? between(here, there, share) : pressed(here, share, x > 0);
	}

	/** What scrolls the bar to the side, and how far so `place` is in its middle. */
	function inView(place: Place | null) {
		const bar = parts.mark()?.parentElement;
		const box = scrollerOf(bar, "x");
		if (!(bar && box && place)) {
			return null;
		}
		const inset =
			box === bar
				? 0
				: bar.getBoundingClientRect().left -
					box.getBoundingClientRect().left +
					box.scrollLeft;
		const left = inset + place.left + (place.width - box.clientWidth) / 2;
		const most = box.scrollWidth - box.clientWidth;
		return { box, left: Math.max(0, Math.min(most, left)) };
	}

	/** What scrolls the page, and how far it is when the content starts on top. */
	function onTop() {
		const root = document.scrollingElement ?? document.documentElement;
		const box = scrollerOf(frame?.parentElement, "y") ?? root;
		if (!frame) {
			return { box, top: 0 };
		}
		const above = Number.parseFloat(getComputedStyle(frame).scrollMarginTop);
		const edge = box === root ? 0 : box.getBoundingClientRect().top;
		const top =
			frame.getBoundingClientRect().top - edge + box.scrollTop - (above || 0);
		return { box, top: Math.max(0, top) };
	}

	function park(tab: string, x: number, top: number) {
		const el = pane(tab);
		if (el) {
			el.inert = true;
			el.style.position = "absolute";
			el.style.left = px(x);
			el.style.top = px(top);
			el.style.width = "100%";
		}
	}

	/** A pane that stays on the page while it is closed stays out of reach. */
	function unpark(el: HTMLElement) {
		el.inert = el.dataset.pane !== parts.tab();
		for (const name of ["position", "left", "top", "width"]) {
			el.style.removeProperty(name);
		}
	}

	function lift() {
		lifted = true;
		const bar = parts.mark()?.parentElement;
		if (bar) {
			bar.dataset.sliding = "";
		}
		if (frame) {
			frame.style.overflow = "clip";
			track().style.position = "relative";
		}
	}

	function dropMark() {
		const mark = parts.mark();
		for (const name of ["left", "width", "margin-top", "transition"]) {
			mark?.style.removeProperty(name);
		}
	}

	/** Gives the tabs their own look back. */
	function dropBar() {
		dropMark();
		const bar = parts.mark()?.parentElement;
		if (bar) {
			delete bar.dataset.sliding;
		}
	}

	/** Ends a slide at once and leaves the page as it was before. */
	function tidy() {
		const old = running;
		running = [];
		lifted = false;
		next = null;
		for (const animation of old) {
			animation.cancel();
		}
		dropBar();
		if (!frame) {
			return;
		}
		frame.style.removeProperty("overflow");
		frame.style.removeProperty("height");
		const content = track();
		content.style.removeProperty("position");
		content.style.removeProperty("transform");
		for (const el of content.children) {
			unpark(el as HTMLElement);
		}
		parts.beside(null);
	}

	/** Slides from where the content, the mark and the height are to rest. */
	function settle(x: number, from: Place | null, height: number) {
		if (!frame) {
			return;
		}
		const mark = parts.mark();
		const timing = { duration: MS, easing: EASE };
		const { box } = onTop();
		const scroll = box.scrollTop;
		track().style.removeProperty("transform");
		frame.style.removeProperty("height");
		dropMark();
		const end = frame.offsetHeight;
		const place = placeOf(parts.tab());
		const main = track().animate(
			[{ transform: `translateX(${px(x)})` }, { transform: "translateX(0)" }],
			timing
		);
		running = [main];
		if (mark && from && place) {
			running.push(mark.animate([from, place].map(markStyle), timing));
		}
		if (Math.abs(end - height) > 1) {
			running.push(
				frame.animate([{ height: px(height) }, { height: px(end) }], timing)
			);
		}
		// Without its height the page was shorter for a moment, and may have moved.
		box.scrollTo({ behavior: "instant", top: scroll });
		const view = inView(place);
		view?.box.scrollTo({ behavior: "smooth", left: view.left });
		main.onfinish = () => {
			if (running[0] === main) {
				tidy();
			}
		};
	}

	/** Opens `tab`. `x` is how far a finger has already moved the content. */
	function to(tab: string, x = 0) {
		const old = parts.tab();
		const tabs = parts.tabs();
		const step = Math.sign(tabs.indexOf(tab) - tabs.indexOf(old));
		if (tab === old) {
			return;
		}
		if (!(step && frame && parts.enabled())) {
			parts.open(tab, null);
			return;
		}
		if (still()) {
			parts.open(tab, null);
			const { box, top } = onTop();
			box.scrollTo({ behavior: "instant", top: Math.min(box.scrollTop, top) });
			return;
		}
		if (!x) {
			tidy();
		}
		const from = markAt(x);
		const height = frame.offsetHeight;
		const was = frame.getBoundingClientRect().top;
		const { box, top } = onTop();
		const scroll = Math.min(box.scrollTop, top);
		lift();
		// Keeps the page as long as it is while one pane takes the other's place.
		frame.style.height = px(height);
		parts.open(tab, old);
		if (parts.tab() !== tab) {
			// Turned down, such as by a question about unsaved changes.
			settle(x, from, height);
			return;
		}
		next = null;
		// The new pane starts on top. The old one keeps its place on the screen.
		box.scrollTo({ behavior: "instant", top: scroll });
		const opened = pane(tab);
		if (opened) {
			unpark(opened);
		}
		park(old, -step * width(), was - frame.getBoundingClientRect().top);
		settle(step * width() + x, from, height);
	}

	/** Whether the finger moves the content; a scroll or a pinch ends the drag. */
	function begins(drag: Drag, touch: Touch, fingers: number): boolean {
		const across = Math.abs(touch.clientX - drag.x);
		const down = Math.abs(touch.clientY - drag.y);
		if (fingers === 1 && Math.max(across, down) < SLOP) {
			return false;
		}
		if (!frame || fingers > 1 || down > across) {
			drag.stop.abort();
			return false;
		}
		drag.moving = true;
		held = true;
		drag.start = drag.x + Math.sign(touch.clientX - drag.x) * SLOP;
		if (!still()) {
			tidy();
			drag.base = frame.offsetHeight;
			drag.pad = drag.base - track().offsetHeight;
			lift();
		}
		return true;
	}

	/** Brings the tab the finger goes to into view on its bar. */
	function moveBar(drag: Drag, side: string | null, share: number) {
		const view = inView(placeOf(side ?? undefined));
		if (view) {
			drag.scrolled ??= view.box.scrollLeft;
			const left = mix(drag.scrolled, view.left, share);
			view.box.scrollTo({ behavior: "instant", left });
		}
	}

	/** Puts the pane beside, the height, the mark and the bar where the finger is. */
	function follow(drag: Drag, way: number) {
		if (!frame) {
			drag.stop.abort();
			return;
		}
		const side = way ? (toward(way) ?? null) : next;
		if (side !== next) {
			next = side;
			parts.beside(side);
		}
		// At the first and the last tab it gives way a little.
		drag.moved = side ? way : way / GIVE;
		const share = Math.min(1, Math.abs(drag.moved) / width());
		if (side && way) {
			const { box, top } = onTop();
			park(side, -Math.sign(way) * width(), Math.max(0, box.scrollTop - top));
		}
		track().style.transform = `translateX(${px(drag.moved)})`;
		// A longer pane makes room for itself on the way in.
		const other = side ? pane(side) : undefined;
		const needs = other ? other.offsetTop + other.offsetHeight + drag.pad : 0;
		frame.style.height = px(Math.max(drag.base, mix(drag.base, needs, share)));
		const mark = parts.mark();
		const at = markAt(drag.moved);
		if (mark && at) {
			Object.assign(mark.style, markStyle(at), { transition: "none" });
		}
		moveBar(drag, side, share);
	}

	function letGo({ moved, recent }: Drag, at: number, done: boolean) {
		const speed = speedOf(recent, at);
		const goal = moved ? toward(moved) : undefined;
		const turns =
			Math.abs(speed) > FLICK
				? Math.sign(speed) === Math.sign(moved)
				: Math.abs(moved) > width() / 2;
		if (done && goal !== undefined && turns) {
			to(goal, still() ? 0 : moved);
		} else if (frame && !still()) {
			settle(moved, markAt(moved), frame.offsetHeight);
		}
	}

	function onTouchStart(event: TouchEvent) {
		const [touch] = event.touches;
		const target = event.target as HTMLElement;
		if (
			!(frame && touch && parts.enabled()) ||
			event.touches.length > 1 ||
			touch.clientX <= SCREEN_EDGE ||
			touch.clientX >= window.innerWidth - SCREEN_EDGE ||
			movesSideways(target, frame)
		) {
			return;
		}
		const { clientX: x, clientY: y, identifier } = touch;
		const drag: Drag = {
			base: 0,
			moved: 0,
			moving: false,
			pad: 0,
			recent: [{ at: event.timeStamp, x }],
			scrolled: null,
			start: x,
			stop: new AbortController(),
			x,
			y,
		};
		const quiet = { passive: true, signal: drag.stop.signal };
		const ours = (e: TouchEvent) =>
			[...e.touches].find((each) => each.identifier === identifier);
		const move = (e: TouchEvent) => {
			const now = ours(e);
			if (!(now && (drag.moving || begins(drag, now, e.touches.length)))) {
				return;
			}
			drag.recent = addMove(drag.recent, { at: e.timeStamp, x: now.clientX });
			const way = now.clientX - drag.start;
			if (still()) {
				drag.moved = way;
			} else {
				follow(drag, way);
			}
		};
		const end = (e: TouchEvent) => {
			const done = e.type === "touchend";
			// Another finger that lets go ends nothing.
			if (done && drag.moving && ours(e)) {
				return;
			}
			drag.stop.abort();
			held = false;
			if (drag.moving) {
				letGo(drag, e.timeStamp, done);
			}
		};
		// On the touched element: it still gets its events when it is replaced.
		target.addEventListener("touchmove", move, quiet);
		target.addEventListener("touchend", end, quiet);
		target.addEventListener("touchcancel", end, quiet);
		// A row that opens its menu on a hold takes the finger over this way.
		frame.addEventListener("touchcancel", end, quiet);
	}

	/**
	 * A box inside that could scroll to the side but fits, such as a short code
	 * line, makes the browser wait for that scroll; touch-action stops at it.
	 * Here from the start: Safari skips a listener added during a touch.
	 */
	function onTouchMove(event: TouchEvent) {
		if (held && event.cancelable) {
			event.preventDefault();
		}
	}

	return {
		/** Gives the slide its frame; returns what takes it away again. */
		attach(el: HTMLElement) {
			frame = el;
			el.addEventListener("touchstart", onTouchStart, { passive: true });
			el.addEventListener("touchmove", onTouchMove, { passive: false });
			return () => {
				el.removeEventListener("touchstart", onTouchStart);
				el.removeEventListener("touchmove", onTouchMove);
				for (const animation of running) {
					animation.onfinish = null;
					animation.cancel();
				}
				running = [];
				// The tabs can stay when their content goes in the middle of a slide.
				dropBar();
				lifted = false;
				held = false;
				next = null;
				frame = null;
			};
		},
		/** Scrolls the bar so the active tab is on it, such as after a reload. */
		show() {
			if (!lifted && parts.enabled()) {
				const view = inView(placeOf(parts.tab()));
				view?.box.scrollTo({ behavior: "instant", left: view.left });
			}
		},
		to: (tab: string) => to(tab),
	};
}
