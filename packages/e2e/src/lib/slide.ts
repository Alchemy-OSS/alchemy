import { expect, type Locator, type Page, test } from "@playwright/test";

import { shoot } from "./drawer";
import type { Finger, Point } from "./finger";

/** A bar of tabs on a page and the frame its content slides in. */
export interface Sliding {
	bar: Locator;
	/** Where a finger lands below the top of the content, when not half way. */
	down?: number;
	frame: Locator;
	/** Where the bar is put on the screen, when a header covers more. */
	top?: number;
}

interface Span {
	left: number;
	tab: string;
	width: number;
}

/** Where everything is at one moment, in px on the screen. */
interface Moment {
	/** The open tab. */
	active: string;
	/** Where a pane is at rest. */
	home: number;
	mark: Omit<Span, "tab"> | null;
	/** The panes a person can see. */
	panes: Span[];
	tabs: Span[];
	/** What a slide set on the page; empty at rest. */
	traces: string[];
	/** How far the whole content moves for one tab. */
	width: number;
}

const STYLES = ["height", "left", "overflow", "position", "top", "transform"];

/** How close a place has to be, in px: half pixels are rounded. */
const NEAR = 2;
/** How long a slide is watched after a tap or a flick. */
const WATCH_MS = 1500;
/** Where the bar stands on the screen while it is checked, in px. */
const BAR_TOP = 80;
/** Where a finger starts for a move to the left, and to the right. */
const RIGHT = 330;
const LEFT = 60;

/** Runs in the page: reads one moment, or every frame for `watch` ms. */
async function readInPage(
	frame: Element,
	{ bar, ms, styles }: { bar: Element | null; ms: number; styles: string[] }
): Promise<Moment[]> {
	const span = (el: Element) => {
		const { left, width } = el.getBoundingClientRect();
		return { left, width };
	};
	const seen = (el: Element) => {
		const { display, opacity, visibility } = getComputedStyle(el);
		return (
			display !== "none" &&
			visibility !== "hidden" &&
			Number(opacity) > 0 &&
			el.getBoundingClientRect().width > 0
		);
	};
	const read = () => {
		const track = frame.firstElementChild as HTMLElement;
		const panes = [...track.children] as HTMLElement[];
		const tabs = [...(bar?.querySelectorAll<HTMLElement>("[data-tab]") ?? [])];
		const open = tabs.find(
			(tab) => tab.ariaSelected === "true" || tab.ariaPressed === "true"
		);
		const mark = bar?.querySelector(
			"[data-slot=slide-mark], [data-slot=tabs-indicator]"
		);
		const styled = [frame as HTMLElement, track, ...panes].flatMap((el) =>
			styles
				.filter((name) => el.style.getPropertyValue(name))
				.map((name) => `${el.dataset.pane ?? el.dataset.slot}: ${name}`)
		);
		return {
			active: open?.dataset.tab ?? "",
			home:
				frame.getBoundingClientRect().left +
				Number.parseFloat(getComputedStyle(frame).paddingLeft),
			mark: mark && seen(mark) ? span(mark) : null,
			panes: panes
				.filter(seen)
				.map((el) => ({ ...span(el), tab: el.dataset.pane ?? "" })),
			tabs: tabs.map((el) => ({ ...span(el), tab: el.dataset.tab ?? "" })),
			traces: bar?.hasAttribute("data-sliding")
				? [...styled, "data-sliding"]
				: styled,
			width: frame.clientWidth,
		};
	};
	const moments = [read()];
	const start = performance.now();
	while (performance.now() - start < ms) {
		await new Promise(requestAnimationFrame);
		moments.push(read());
	}
	return moments;
}

async function watch({ bar, frame }: Sliding, ms: number): Promise<Moment[]> {
	return await frame.evaluate(readInPage, {
		bar: await bar.elementHandle(),
		ms,
		styles: STYLES,
	});
}

async function now(sliding: Sliding): Promise<Moment> {
	const [moment] = await watch(sliding, 0);
	if (!moment) {
		throw new Error("The tabs are not on the page");
	}
	return moment;
}

const tabIn = (bar: Locator, tab: string) => bar.locator(`[data-tab="${tab}"]`);

/** The page is as it was before any slide, with `tab` open. */
export async function expectAtRest(
	sliding: Sliding,
	tab: string
): Promise<void> {
	await expect(async () => {
		const { active, panes, traces } = await now(sliding);
		expect(active).toBe(tab);
		expect(traces).toEqual([]);
		expect(panes.map((pane) => pane.tab)).toEqual([tab]);
	}).toPass({ timeout: 10_000 });
}

/** Puts the bar near the top of the screen; the page does not glide there. */
export async function bringUp({ bar, top = BAR_TOP }: Sliding): Promise<void> {
	await bar.evaluate((el, at) => {
		const from = el.getBoundingClientRect().top + window.scrollY;
		window.scrollTo({ behavior: "instant", top: from - at });
	}, top);
}

/** A place in the content where a finger can land. */
async function startIn({ down, frame }: Sliding, x: number): Promise<Point> {
	const box = await frame.boundingBox();
	if (!box) {
		throw new Error("The content is not on the screen");
	}
	const below = down ?? Math.min(box.height / 2, 200);
	return { x, y: Math.max(box.y, 0) + below };
}

/** The content and the mark are as far on their way from `from` to `to`. */
function expectBetween(moment: Moment, from: string, to: string): void {
	const { home, mark, panes, tabs, width } = moment;
	const open = panes.find((pane) => pane.tab === from);
	const beside = panes.find((pane) => pane.tab === to);
	const start = tabs.find((tab) => tab.tab === from);
	const end = tabs.find((tab) => tab.tab === to);
	if (!(mark && open && beside && start && end)) {
		throw new Error(`Not between two tabs: ${JSON.stringify(moment)}`);
	}
	const share = Math.abs(open.left - home) / width;
	expect(share).toBeGreaterThan(0.3);
	expect(share).toBeLessThan(0.7);
	// The two panes stand side by side.
	expect(Math.abs(Math.abs(beside.left - open.left) - width)).toBeLessThan(
		NEAR
	);
	const due = start.left + (end.left - start.left) * share;
	expect(Math.abs(mark.left - due)).toBeLessThan(NEAR * 2);
}

/** At least one frame showed the content and the mark on their way. */
function expectSlid(moments: readonly Moment[], to: string): void {
	const between = moments.filter(({ home, mark, panes, tabs }) => {
		const pane = panes.find((each) => each.tab === to);
		const end = tabs.find((each) => each.tab === to);
		return (
			pane &&
			end &&
			mark &&
			Math.abs(pane.left - home) > NEAR * 2 &&
			Math.abs(mark.left - end.left) > NEAR
		);
	});
	expect(between.length).toBeGreaterThan(0);
}

/** Taps a tab while the content is watched, from before the tap on. */
async function tapAndWatch(sliding: Sliding, tab: string): Promise<Moment[]> {
	const target = tabIn(sliding.bar, tab);
	// Its bar may have to scroll to it first, which takes time of its own.
	await target.scrollIntoViewIfNeeded();
	const [moments] = await Promise.all([watch(sliding, WATCH_MS), target.tap()]);
	return moments;
}

/** The first tab, the one next to it and the last, in the order of the bar. */
async function tabsOf(sliding: Sliding) {
	let tabs: string[] = [];
	// A bar can get more tabs when the page has loaded.
	await expect(async () => {
		const before = tabs;
		tabs = (await now(sliding)).tabs.map(({ tab }) => tab);
		expect(tabs).toEqual(before);
	}).toPass({ intervals: [1000], timeout: 15_000 });
	const [first, second] = tabs;
	const last = tabs.at(-1);
	if (!(first && second && last)) {
		throw new Error("There are not two tabs to slide between");
	}
	return { first, last, second, third: tabs[2] };
}

/** A drag past the first or the last tab gives way a little and comes back. */
async function expectGives(
	sliding: Sliding,
	finger: Finger,
	tab: string,
	way: 1 | -1
): Promise<void> {
	const from = await startIn(sliding, way > 0 ? LEFT : RIGHT);
	const rest = await now(sliding);
	await finger.pull(from, { x: from.x + way * 200, y: from.y });
	const { home, mark, panes } = await now(sliding);
	await finger.lift();
	const moved = ((panes[0]?.left ?? home) - home) * way;
	expect(panes).toHaveLength(1);
	expect(moved).toBeGreaterThan(20);
	expect(moved).toBeLessThan(80);
	const full = rest.tabs.find((each) => each.tab === tab)?.width ?? 0;
	expect(mark?.width ?? full).toBeLessThan(full);
	await expectAtRest(sliding, tab);
}

/**
 * Every way a finger moves a bar of tabs, each checked by where things are:
 * half way, back again, a flick, both ends, and a tap past a tab. After each
 * one the page is as it was. Pictures: `<name>-halfway` and `<name>-open`.
 */
export async function proveSlide(
	page: Page,
	finger: Finger,
	sliding: Sliding,
	name: string
): Promise<void> {
	const { first, last, second, third } = await tabsOf(sliding);
	const open = async (tab: string) => {
		await tabIn(sliding.bar, tab).tap();
		await expectAtRest(sliding, tab);
		await bringUp(sliding);
	};

	await test.step(`${name}: a slow drag stops between two tabs`, async () => {
		await open(first);
		const from = await startIn(sliding, RIGHT);
		const { width } = await now(sliding);
		await finger.pull(from, { x: from.x - width / 2, y: from.y });
		expectBetween(await now(sliding), first, second);
		await shoot(page, `${name}-halfway`);
		expectBetween(await now(sliding), first, second);
		await finger.lift();
		await expectAtRest(sliding, first);
	});

	await test.step(`${name}: a short slow drag goes back`, async () => {
		const from = await startIn(sliding, RIGHT);
		await finger.drag(from, { x: from.x - 90, y: from.y });
		await expectAtRest(sliding, first);
	});

	await test.step(`${name}: a flick opens the next tab`, async () => {
		const from = await startIn(sliding, RIGHT);
		await finger.drag(from, { x: from.x - 160, y: from.y }, { flick: true });
		await expectAtRest(sliding, second);
		await shoot(page, `${name}-open`);
		const back = await startIn(sliding, LEFT);
		await finger.drag(back, { x: back.x + 160, y: back.y }, { flick: true });
		await expectAtRest(sliding, first);
	});

	await test.step(`${name}: both ends give way and come back`, async () => {
		await expectGives(sliding, finger, first, 1);
		await open(last);
		await expectGives(sliding, finger, last, -1);
		await open(first);
	});

	await test.step(`${name}: a tap slides, also past a tab`, async () => {
		const to = third ?? second;
		expectSlid(await tapAndWatch(sliding, to), to);
		await expectAtRest(sliding, to);
		await open(first);
	});
}

/** A flick from far down the page: the new content starts on top. */
export async function expectStartsOnTop(
	page: Page,
	finger: Finger,
	sliding: Sliding
): Promise<void> {
	const { first, second } = await tabsOf(sliding);
	await tabIn(sliding.bar, first).tap();
	await expectAtRest(sliding, first);
	await bringUp(sliding);
	const before = await page.evaluate(() => {
		window.scrollBy({ behavior: "instant", top: 900 });
		return window.scrollY;
	});
	await expect(sliding.bar).not.toBeInViewport();
	await finger.drag({ x: RIGHT, y: 400 }, { x: 170, y: 400 }, { flick: true });
	await expectAtRest(sliding, second);
	expect(await page.evaluate(() => window.scrollY)).toBeLessThan(before - 300);
	await expect(sliding.bar).toBeInViewport({ ratio: 0.9 });
	const box = await sliding.frame.boundingBox();
	expect(box?.y ?? -1).toBeGreaterThan(0);
	expect(box?.y ?? 844).toBeLessThan(250);
}

/** Scrolling down and a list that scrolls to the side belong to the browser. */
export async function expectScrolls(
	page: Page,
	finger: Finger,
	sliding: Sliding
): Promise<void> {
	const { first } = await tabsOf(sliding);
	await tabIn(sliding.bar, first).tap();
	await expectAtRest(sliding, first);
	await bringUp(sliding);
	const before = await page.evaluate(() => window.scrollY);
	const from = await startIn(sliding, 200);
	await finger.drag(from, { x: from.x, y: from.y - 200 });
	await expect
		.poll(() => page.evaluate(() => window.scrollY))
		.toBeGreaterThan(before + 100);
	await expectAtRest(sliding, first);

	// A list like that, put in the content for this check.
	await bringUp(sliding);
	const list = sliding.frame.locator("[data-test-list]");
	await sliding.frame.locator(`[data-pane="${first}"]`).evaluate((pane) => {
		const box = document.createElement("div");
		box.dataset.testList = "";
		box.style.cssText = "height: 80px; overflow-x: auto";
		const wide = document.createElement("div");
		wide.style.cssText = "height: 60px; width: 1200px";
		box.append(wide);
		pane.prepend(box);
	});
	const on = await list.boundingBox();
	const y = (on?.y ?? 0) + 30;
	await finger.drag({ x: 300, y }, { x: 120, y });
	await expect
		.poll(() => list.evaluate((el) => el.scrollLeft))
		.toBeGreaterThan(100);
	await expectAtRest(sliding, first);
	await list.evaluate((el) => el.remove());
}

/** The bar of a mark: what holds the tabs. */
export const barIn = (scope: Locator): Locator =>
	scope.locator("[data-slot=slide-mark]").locator("..");

export const framesIn = (scope: Locator | Page): Locator =>
	scope.locator("[data-slot=slide-frame]");

/** The next tab is open at once: no frame shows anything on its way. */
export async function expectNoSlide(
	sliding: Sliding,
	change: () => Promise<void>
): Promise<void> {
	const { first, second } = await tabsOf(sliding);
	await expectAtRest(sliding, first);
	const [moments] = await Promise.all([watch(sliding, WATCH_MS), change()]);
	for (const { home, panes, traces } of moments) {
		expect(traces).toEqual([]);
		for (const pane of panes) {
			expect(Math.abs(pane.left - home)).toBeLessThan(NEAR);
		}
	}
	await expectAtRest(sliding, second);
}
