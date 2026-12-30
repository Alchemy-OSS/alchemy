/**
 * Pausing the console: a gate between the console stream and the views that
 * holds new lines back while paused, and the label for held lines.
 */

export interface ConsoleStreamEvent {
	lines: string[];
	/** The user asked for this reset (clear, load history): never held back. */
	now?: boolean;
	type: "append" | "reset";
}
type StreamListener = (event: ConsoleStreamEvent) => void;
type StreamSubscribe = (listener: StreamListener) => () => void;

interface GateEntry {
	held: number;
	pending: ConsoleStreamEvent | null;
	/** The source hands over the current buffer first; that always passes. */
	primed: boolean;
}

function mergePending(
	pending: ConsoleStreamEvent | null,
	event: ConsoleStreamEvent
): ConsoleStreamEvent {
	if (event.type === "reset" || pending === null) {
		return { lines: [...event.lines], type: event.type };
	}
	return { lines: [...pending.lines, ...event.lines], type: pending.type };
}

/**
 * Sits between the console stream and the views. While paused it holds new
 * lines back, so the log stands still to be read; resuming delivers them in
 * order. Nothing is lost: the socket's own buffer keeps filling meanwhile.
 * What the user asks for (clear, load history) shows at once, still paused.
 */
export class ConsoleGate {
	#paused = false;
	readonly #source: StreamSubscribe;
	readonly #entries = new Map<StreamListener, GateEntry>();
	readonly #heldListeners = new Set<(held: number) => void>();

	constructor(source: StreamSubscribe) {
		this.#source = source;
	}

	get paused(): boolean {
		return this.#paused;
	}

	/** Lines held back since the pause (the most any view is waiting for). */
	get held(): number {
		let held = 0;
		for (const entry of this.#entries.values()) {
			held = Math.max(held, entry.held);
		}
		return held;
	}

	readonly subscribe = (listener: StreamListener): (() => void) => {
		const entry: GateEntry = { held: 0, pending: null, primed: false };
		this.#entries.set(listener, entry);
		const unsubscribe = this.#source((event) =>
			this.#deliver(listener, entry, event)
		);
		entry.primed = true;
		return () => {
			unsubscribe();
			this.#entries.delete(listener);
			this.#emitHeld();
		};
	};

	/** Hear how many lines are held back. Returns the function that stops it. */
	readonly onHeld = (listener: (held: number) => void): (() => void) => {
		this.#heldListeners.add(listener);
		return () => {
			this.#heldListeners.delete(listener);
		};
	};

	setPaused(paused: boolean): void {
		if (paused === this.#paused) {
			return;
		}
		this.#paused = paused;
		if (paused) {
			return;
		}
		for (const [listener, entry] of this.#entries) {
			const { pending } = entry;
			entry.pending = null;
			entry.held = 0;
			if (pending) {
				listener(pending);
			}
		}
		this.#emitHeld();
	}

	#deliver(
		listener: StreamListener,
		entry: GateEntry,
		event: ConsoleStreamEvent
	) {
		// biome-ignore lint/suspicious/noUnnecessaryConditions: #paused changes through setPaused; the checker reads only its first value
		if (!(this.#paused && entry.primed)) {
			entry.primed = true;
			listener(event);
			return;
		}
		if (event.type === "reset" && event.now) {
			// The new buffer holds the lines that were waiting (or cleared them).
			entry.pending = null;
			entry.held = 0;
			listener(event);
			this.#emitHeld();
			return;
		}
		entry.pending = mergePending(entry.pending, event);
		entry.held = event.type === "reset" ? 0 : entry.held + event.lines.length;
		this.#emitHeld();
	}

	#emitHeld() {
		const { held } = this;
		for (const listener of this.#heldListeners) {
			listener(held);
		}
	}
}

/** "Paused", "Paused, 12 new lines", "12 new lines" or "Latest". */
export function newLinesLabel(paused: boolean, count: number): string {
	const lines = count === 1 ? "1 new line" : `${count} new lines`;
	if (paused) {
		return count > 0 ? `Paused, ${lines}` : "Paused";
	}
	return count > 0 ? lines : "Jump to latest";
}
