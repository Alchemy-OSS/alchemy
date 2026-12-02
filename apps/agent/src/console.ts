import { CONSOLE_SCROLLBACK_LINES } from "@alchemy/shared/protocol";

/**
 * Least time between two console events. A line after a quiet spell is
 * sent at once (lines of the same output chunk still share one event);
 * during a flood the lines are batched so at most one event leaves per
 * interval, which keeps the browser and the control plane rate limits calm.
 */
export const FLUSH_INTERVAL_MS = 100;
export const MAX_LINES_PER_EVENT = 500;

/** Clock and timer of a {@link ConsoleBuffer} (tests pass a fake one). */
export interface ConsoleTimers {
	now: () => number;
	/** Run `run` after `ms`; returns a cancel function. */
	schedule: (run: () => void, ms: number) => () => void;
}

const REAL_TIMERS: ConsoleTimers = {
	now: () => performance.now(),
	schedule: (run, ms) => {
		const timer = setTimeout(run, ms);
		return () => clearTimeout(timer);
	},
};

/**
 * Verdict of a {@link LineCapture} for one console line:
 * - `ignore`: not part of the reply (passes through to the console);
 * - `take`: part of the reply, keep collecting;
 * - `done`: the last line of the reply (taken), the capture resolves.
 */
export type LineVerdict = "ignore" | "take" | "done";

export interface LineCapture {
	/** Classify each new line; `taken` holds the lines taken so far. */
	accept: (line: string, taken: readonly string[]) => LineVerdict;
	/** Taken lines are kept out of the scrollback and the console stream. */
	hide?: boolean;
	/** After the first taken line, resolve once no line was taken for this long. */
	idleMs?: number;
	/** Stop early (e.g. the command could not be sent). */
	signal?: AbortSignal;
	/** Resolve with whatever was taken after this long. */
	timeoutMs: number;
}

interface ActiveCapture {
	capture: LineCapture;
	finish: () => void;
	/** Someone typed a command meanwhile: the reply may be theirs, show it. */
	reveal: boolean;
	taken: string[];
	touch: () => void;
}

/** Console scrollback + throttled line emitter. */
export class ConsoleBuffer {
	private readonly capacity: number;
	private readonly emit: (lines: string[]) => void;
	/**
	 * Scrollback; holds up to twice `capacity` lines so trimming is one
	 * splice per `capacity` lines instead of moving the whole array on every
	 * line. {@link history} only ever returns the newest `capacity`.
	 */
	private readonly lines: string[] = [];
	private readonly listeners = new Set<(line: string) => void>();
	private readonly pending: string[] = [];
	private readonly captures = new Set<ActiveCapture>();
	private readonly timers: ConsoleTimers;
	private cancelFlush: (() => void) | null = null;
	private lastFlushAt = Number.NEGATIVE_INFINITY;

	constructor(
		emit: (lines: string[]) => void,
		capacity = CONSOLE_SCROLLBACK_LINES,
		timers: ConsoleTimers = REAL_TIMERS
	) {
		this.emit = emit;
		this.capacity = capacity;
		this.timers = timers;
	}

	push(line: string): void {
		if (this.offerToCaptures(line)) {
			return;
		}
		this.lines.push(line);
		if (this.lines.length >= this.capacity * 2) {
			this.lines.splice(0, this.lines.length - this.capacity);
		}
		this.pending.push(line);
		for (const listener of this.listeners) {
			try {
				listener(line);
			} catch {
				// Listener errors must not break the console.
			}
		}
		if (this.pending.length >= MAX_LINES_PER_EVENT) {
			this.flush();
		} else {
			this.scheduleFlush();
		}
	}

	/**
	 * Flush on the next timer turn after a quiet spell (so one output chunk
	 * is one event), else once FLUSH_INTERVAL_MS passed since the last flush.
	 */
	private scheduleFlush(): void {
		if (this.cancelFlush) {
			return;
		}
		const wait = Math.max(
			0,
			this.lastFlushAt + FLUSH_INTERVAL_MS - this.timers.now()
		);
		this.cancelFlush = this.timers.schedule(() => {
			this.cancelFlush = null;
			this.flush();
		}, wait);
	}

	/** Returns true when a hiding capture consumed the line. */
	private offerToCaptures(line: string): boolean {
		for (const active of [...this.captures]) {
			let verdict: LineVerdict;
			try {
				verdict = active.capture.accept(line, active.taken);
			} catch {
				verdict = "ignore";
			}
			if (verdict === "ignore") {
				continue;
			}
			active.taken.push(line);
			if (verdict === "done") {
				active.finish();
			} else {
				active.touch();
			}
			// A line belongs to at most one reply.
			return active.capture.hide === true && !active.reveal;
		}
		return false;
	}

	/**
	 * Collect the reply to a console command: register the capture BEFORE
	 * sending the command. Resolves with the taken lines when the reply is
	 * complete (`done`), after `idleMs` without a new reply line, or at
	 * `timeoutMs` (possibly with no lines).
	 */
	waitForLines(capture: LineCapture): Promise<string[]> {
		return new Promise((resolve) => {
			let idleTimer: ReturnType<typeof setTimeout> | null = null;
			const active: ActiveCapture = {
				capture,
				finish: () => {
					clearTimeout(timer);
					if (idleTimer) {
						clearTimeout(idleTimer);
					}
					capture.signal?.removeEventListener("abort", active.finish);
					this.captures.delete(active);
					resolve(active.taken);
				},
				reveal: false,
				taken: [],
				touch: () => {
					if (capture.idleMs === undefined) {
						return;
					}
					if (idleTimer) {
						clearTimeout(idleTimer);
					}
					idleTimer = setTimeout(active.finish, capture.idleMs);
				},
			};
			const timer = setTimeout(active.finish, capture.timeoutMs);
			if (capture.signal?.aborted) {
				active.finish();
				return;
			}
			capture.signal?.addEventListener("abort", active.finish, { once: true });
			this.captures.add(active);
		});
	}

	/**
	 * A user/console command was written to the game: replies captured from
	 * now on are shown even by hiding captures (they may answer that command).
	 */
	noteUserInput(): void {
		for (const active of this.captures) {
			active.reveal = true;
		}
	}

	flush(): void {
		this.cancelFlush?.();
		this.cancelFlush = null;
		if (this.pending.length === 0) {
			return;
		}
		this.lastFlushAt = this.timers.now();
		while (this.pending.length > 0) {
			this.emit(this.pending.splice(0, MAX_LINES_PER_EVENT));
		}
	}

	history(count: number): string[] {
		const kept =
			this.lines.length > this.capacity
				? this.lines.slice(-this.capacity)
				: this.lines;
		return kept.slice(-count);
	}

	/** Subscribe to every line; returns an unsubscribe function. */
	onLine(listener: (line: string) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	/** Resolve true when a line matching `pattern` is seen within `timeoutMs`. */
	waitFor(pattern: RegExp, timeoutMs: number): Promise<boolean> {
		return new Promise((resolve) => {
			const timer = setTimeout(() => {
				off();
				resolve(false);
			}, timeoutMs);
			const off = this.onLine((line) => {
				if (pattern.test(line)) {
					clearTimeout(timer);
					off();
					resolve(true);
				}
			});
		});
	}
}
