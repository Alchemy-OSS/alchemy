import { formatAgo } from "./format";

/** How often a "3 minutes ago" on an open page is worked out again. */
export const AGO_TICK_MS = 10_000;

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function tick() {
	for (const listener of listeners) {
		listener();
	}
}

/** One timer for the whole page, however many times are on it. */
export function subscribeAgoClock(listener: () => void): () => void {
	listeners.add(listener);
	timer ??= setInterval(tick, AGO_TICK_MS);
	return () => {
		listeners.delete(listener);
		if (listeners.size === 0 && timer !== null) {
			clearInterval(timer);
			timer = null;
		}
	};
}

/** The start of the current tick: stable between two ticks. */
export function agoClockNow(time = Date.now()): number {
	return Math.floor(time / AGO_TICK_MS) * AGO_TICK_MS;
}

/**
 * `formatAgo` on the shared clock. The clock runs up to one tick behind, so
 * something that happened since the last tick is "now", not "in 6 seconds".
 */
export function formatAgoAt(at: number | string, clock: number): string {
	const time = new Date(at).getTime();
	const sinceTick = time > clock && time <= clock + AGO_TICK_MS;
	return formatAgo(at, sinceTick ? time : clock);
}
