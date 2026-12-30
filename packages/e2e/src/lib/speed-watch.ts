import type { Page } from "@playwright/test";

/** Something a person can use on the screen, and how to see that it is there. */
export interface SpeedView {
	name: string;
	/** Every one of these shows, with its text where one is given. */
	needs: { selector: string; text?: string }[];
	/** The page that shows it: another page may show the same thing. */
	path: string;
}

/** One jump of the page: when, how big, and what moved from where to where. */
export interface PageShift {
	/** Ms after the document was opened. */
	at: number;
	moved: { from: string; to: string; what: string }[];
	value: number;
}

interface SpeedState {
	/** When the last click or tap happened (ms since 1970, as `Date.now()`). */
	clickedAt: number;
	/** How long each click, tap or key took until the next paint, by interaction. */
	delays: Record<string, number>;
	/** When each view was first painted, on the same clock. */
	seen: Record<string, number>;
	/** Layout shifts without a click just before them. */
	shifts: PageShift[];
}
type SpeedWindow = Window & { alchemySpeed: SpeedState };

/** The browser reports a delay from this length on: one frame. */
export const SHORTEST_DELAY_MS = 16;

/**
 * Runs in the page before its own scripts. Every time is on the clock of the
 * computer, not of the document, so a redirect to another document does not
 * start the count again.
 */
function watchPage({
	shortest,
	views,
}: {
	shortest: number;
	views: SpeedView[];
}): void {
	const state: SpeedState = { clickedAt: 0, delays: {}, seen: {}, shifts: [] };
	(window as unknown as SpeedWindow).alchemySpeed = state;
	const { timeOrigin } = performance;
	performance.setResourceTimingBufferSize(2000);
	window.addEventListener(
		"click",
		(event) => {
			state.clickedAt = timeOrigin + event.timeStamp;
		},
		true
	);
	const place = ({ height, width, x, y }: DOMRectReadOnly): string =>
		`${Math.round(x)},${Math.round(y)} ${Math.round(width)}x${Math.round(height)}`;
	new PerformanceObserver((list) => {
		for (const entry of list.getEntries()) {
			const { hadRecentInput, sources, value } = entry as PerformanceEntry & {
				hadRecentInput: boolean;
				sources: {
					currentRect: DOMRectReadOnly;
					node: Node | null;
					previousRect: DOMRectReadOnly;
				}[];
				value: number;
			};
			if (hadRecentInput) {
				continue;
			}
			state.shifts.push({
				at: Math.round(entry.startTime),
				moved: sources.map(({ currentRect, node, previousRect }) => ({
					from: place(previousRect),
					to: place(currentRect),
					// The opening tag; a node that is gone has no name.
					what:
						node instanceof Element
							? (node.outerHTML.split(">")[0] ?? "").slice(0, 160)
							: (node?.nodeName ?? "gone"),
				})),
				value,
			});
		}
	}).observe({ buffered: true, type: "layout-shift" });
	new PerformanceObserver((list) => {
		for (const entry of list.getEntries()) {
			const { duration, interactionId } = entry as PerformanceEntry & {
				interactionId: number;
			};
			if (interactionId) {
				state.delays[interactionId] = Math.max(
					state.delays[interactionId] ?? 0,
					duration
				);
			}
		}
	}).observe({
		buffered: true,
		durationThreshold: shortest,
		type: "event",
	} as PerformanceObserverInit);

	const shows = ({ selector, text }: SpeedView["needs"][number]): boolean =>
		Array.from(document.querySelectorAll(selector)).some(
			(element) =>
				(element.textContent ?? "").includes(text ?? "") &&
				element.checkVisibility({
					opacityProperty: true,
					visibilityProperty: true,
				})
		);
	const look = (): void => {
		const missing = views.filter((view) => !state.seen[view.name]);
		const ready = missing.filter(
			(view) => view.path === location.pathname && view.needs.every(shows)
		);
		for (const { name } of ready) {
			// The frame that shows it is painted when this message arrives.
			const painted = new MessageChannel();
			painted.port1.onmessage = () => {
				state.seen[name] ??= timeOrigin + performance.now();
			};
			painted.port2.postMessage(null);
		}
		if (missing.length > 0) {
			requestAnimationFrame(look);
		}
	};
	requestAnimationFrame(look);
}

/** Starts watching every document this page opens. */
export async function watchSpeed(
	page: Page,
	views: SpeedView[]
): Promise<void> {
	await page.addInitScript(watchPage, { shortest: SHORTEST_DELAY_MS, views });
}

/** When `name` was painted, in ms after `from` or after the last click. */
export async function timeToView(
	page: Page,
	name: string,
	from?: number
): Promise<number> {
	const seen = await page.waitForFunction(
		(view) => {
			const { alchemySpeed } = window as unknown as SpeedWindow;
			const at = alchemySpeed.seen[view];
			return at ? { at, clickedAt: alchemySpeed.clickedAt } : null;
		},
		name,
		{ polling: 100, timeout: 90_000 }
	);
	const times = await seen.jsonValue();
	if (!times) {
		throw new Error(`${name} did not show`);
	}
	return times.at - (from ?? times.clickedAt);
}

/** Waits until the page has loaded nothing for a while; gives up after 20 s. */
export async function waitForQuiet(page: Page): Promise<void> {
	await page
		.waitForFunction(
			(quiet) => {
				const last = performance.getEntriesByType("resource").at(-1) as
					| PerformanceResourceTiming
					| undefined;
				return performance.now() - (last?.responseEnd ?? 0) > quiet;
			},
			2500,
			{ polling: 250, timeout: 20_000 }
		)
		.catch(() => undefined);
}

/** The delays since the last call, one per click, tap or key that took a frame. */
export function takeDelays(page: Page): Promise<number[]> {
	return page.evaluate(async () => {
		// The browser reports a delay after the paint that ends it.
		for (let frame = 0; frame < 5; frame += 1) {
			await new Promise((resolve) => requestAnimationFrame(resolve));
		}
		const { alchemySpeed } = window as unknown as SpeedWindow;
		const delays = Object.values(alchemySpeed.delays);
		alchemySpeed.delays = {};
		return delays;
	});
}

export interface LoadDetails {
	files: { end: number; kb: number; start: number; url: string }[];
	scriptKb: number;
	/** All of `shifts` together. */
	shift: number;
	shifts: PageShift[];
}

/** What the page has loaded, in ms after `from`: shows why a view was late. */
export function loadDetails(page: Page, from: number): Promise<LoadDetails> {
	return page.evaluate((start) => {
		const offset = performance.timeOrigin - start;
		const entries = performance.getEntriesByType(
			"resource"
		) as PerformanceResourceTiming[];
		const kb = (bytes: number) => Math.round(bytes / 1024);
		const { shifts } = (window as unknown as SpeedWindow).alchemySpeed;
		return {
			files: entries.map((entry) => ({
				end: Math.round(offset + entry.responseEnd),
				kb: kb(entry.transferSize),
				start: Math.round(offset + entry.startTime),
				url: entry.name,
			})),
			scriptKb: kb(
				entries
					.filter((entry) => new URL(entry.name).pathname.endsWith(".js"))
					.reduce((sum, entry) => sum + entry.transferSize, 0)
			),
			shift: shifts.reduce((sum, { value }) => sum + value, 0),
			shifts,
		};
	}, from);
}
