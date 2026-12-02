import { describe, expect, test } from "bun:test";

import {
	ConsoleBuffer,
	type ConsoleTimers,
	FLUSH_INTERVAL_MS,
	MAX_LINES_PER_EVENT,
} from "../src/console";

/** Manual clock: timers run only when the test advances time. */
class FakeTimers implements ConsoleTimers {
	private clock = 0;
	private queue: { at: number; run: () => void }[] = [];

	now = () => this.clock;

	schedule = (run: () => void, ms: number) => {
		const entry = { at: this.clock + ms, run };
		this.queue.push(entry);
		return () => {
			this.queue = this.queue.filter((item) => item !== entry);
		};
	};

	advance(ms: number): void {
		const until = this.clock + ms;
		const nextDue = () =>
			this.queue
				.filter((item) => item.at <= until)
				.sort((a, b) => a.at - b.at)[0];
		let due = nextDue();
		while (due) {
			const current = due;
			this.queue = this.queue.filter((item) => item !== current);
			this.clock = current.at;
			current.run();
			due = nextDue();
		}
		this.clock = until;
	}
}

function setup(capacity?: number) {
	const timers = new FakeTimers();
	const events: string[][] = [];
	const buffer = new ConsoleBuffer(
		(lines) => events.push(lines),
		capacity,
		timers
	);
	return { buffer, events, timers };
}

describe("agent console flush", () => {
	test("a line after a quiet spell leaves on the next timer turn", () => {
		const { buffer, events, timers } = setup();
		buffer.push("Player joined");
		expect(events).toEqual([]);
		timers.advance(0);
		expect(events).toEqual([["Player joined"]]);
	});

	test("lines of one output chunk share one event", () => {
		const { buffer, events, timers } = setup();
		buffer.push("a");
		buffer.push("b");
		buffer.push("c");
		timers.advance(0);
		expect(events).toEqual([["a", "b", "c"]]);
	});

	test("a busy console sends at most one event per interval", () => {
		const { buffer, events, timers } = setup();
		buffer.push("first");
		timers.advance(0);
		timers.advance(10);
		buffer.push("second");
		timers.advance(FLUSH_INTERVAL_MS - 11);
		expect(events).toEqual([["first"]]);
		buffer.push("third");
		timers.advance(1);
		expect(events).toEqual([["first"], ["second", "third"]]);
		// Quiet again for a full interval: the next line goes out at once.
		timers.advance(FLUSH_INTERVAL_MS);
		buffer.push("fourth");
		timers.advance(0);
		expect(events.at(-1)).toEqual(["fourth"]);
	});

	test("a flood is cut into events of at most MAX_LINES_PER_EVENT lines", () => {
		const { buffer, events, timers } = setup();
		buffer.push("start");
		timers.advance(0);
		const flood = MAX_LINES_PER_EVENT + 20;
		for (let index = 0; index < flood; index += 1) {
			buffer.push(`flood ${index}`);
		}
		// The full event left at once; the rest waits for the interval.
		expect(events).toHaveLength(2);
		expect(events[1]).toHaveLength(MAX_LINES_PER_EVENT);
		timers.advance(FLUSH_INTERVAL_MS);
		expect(events).toHaveLength(3);
		expect(events[2]).toHaveLength(20);
		expect(events.flat()).toHaveLength(flood + 1);
	});

	test("an explicit flush sends the queue and cancels the timer", () => {
		const { buffer, events, timers } = setup();
		buffer.push("bye");
		buffer.flush();
		expect(events).toEqual([["bye"]]);
		timers.advance(FLUSH_INTERVAL_MS * 2);
		expect(events).toEqual([["bye"]]);
	});

	test("history returns the newest lines within the capacity", () => {
		const { buffer } = setup(3);
		for (let index = 1; index <= 10; index += 1) {
			buffer.push(String(index));
		}
		expect(buffer.history(10)).toEqual(["8", "9", "10"]);
		expect(buffer.history(2)).toEqual(["9", "10"]);
	});
});
