/**
 * Flood limits of an agent tunnel: the offline event buffer an agent may
 * flush after hello, the dropped and oversized frame windows that close a
 * tunnel, the reconnect allowance, and the agent request rate.
 */

/** Events an agent may send between hello and welcome (its offline buffer). */
export const MAX_PENDING_EVENTS = 2000;
/** ...and at most this many bytes of them (v3 H10). */
export const MAX_PENDING_EVENT_BYTES = 4 * 1024 * 1024;
/** Violations (dropped frames) are counted over this sliding window... */
export const VIOLATION_WINDOW_MS = 10_000;
/** ...and the tunnel is closed once this many frames were dropped in it... */
export const MAX_DROPPED_FRAMES = 50;
/** ...or this many oversized frames arrived in it. */
export const MAX_OVERSIZED_FRAMES = 3;
/**
 * Reconnect allowance: right after connecting, an agent flushes the events
 * it buffered while offline (up to 1000 in the agent). Frames within this
 * window and budget are not charged to the rate buckets, so a reconnect
 * after an outage is never mistaken for a flood.
 */
export const FLUSH_WINDOW_MS = 30_000;
export const FLUSH_ALLOWANCE_FRAMES = 1500;
export const FLUSH_ALLOWANCE_BYTES = 64 * 1024 * 1024;
/** v4: agent `request` frames per connection: sustained rate and burst. */
export const AGENT_REQUESTS_PER_SECOND = 2;
export const AGENT_REQUEST_BURST_SECONDS = 10;

export interface FlushAllowance {
	bytes: number;
	frames: number;
	until: number;
}

/** Spend the reconnect allowance on a frame; false once it is used up or expired. */
export function spendFlushAllowance(
	flush: FlushAllowance,
	bytes: number,
	now: number
): boolean {
	if (now > flush.until || flush.frames < 1 || flush.bytes < bytes) {
		return false;
	}
	flush.frames -= 1;
	flush.bytes -= bytes;
	return true;
}

export interface ViolationWindow {
	dropped: number;
	oversized: number;
	startedAt: number;
}
