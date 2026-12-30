import { describe, expect, test } from "bun:test";

import { ConsoleGate, type ConsoleStreamEvent } from "./console-view-pause";

describe("console pause gate", () => {
	function source() {
		const listeners = new Set<(event: ConsoleStreamEvent) => void>();
		let buffer: string[] = ["a"];
		return {
			emit(event: ConsoleStreamEvent) {
				buffer =
					event.type === "reset" ? event.lines : [...buffer, ...event.lines];
				for (const listener of listeners) {
					listener(event);
				}
			},
			listeners,
			subscribe(listener: (event: ConsoleStreamEvent) => void) {
				listeners.add(listener);
				listener({ lines: buffer, type: "reset" });
				return () => {
					listeners.delete(listener);
				};
			},
		};
	}

	test("passes events through while not paused", () => {
		const stream = source();
		const gate = new ConsoleGate(stream.subscribe);
		const seen: ConsoleStreamEvent[] = [];
		const stop = gate.subscribe((event) => seen.push(event));
		stream.emit({ lines: ["b"], type: "append" });
		expect(seen).toEqual([
			{ lines: ["a"], type: "reset" },
			{ lines: ["b"], type: "append" },
		]);
		expect(gate.held).toBe(0);
		stop();
		expect(stream.listeners.size).toBe(0);
	});

	test("holds lines back while paused and delivers them in order", () => {
		const stream = source();
		const gate = new ConsoleGate(stream.subscribe);
		const seen: ConsoleStreamEvent[] = [];
		const held: number[] = [];
		gate.subscribe((event) => seen.push(event));
		const stopHeld = gate.onHeld((count) => held.push(count));
		gate.setPaused(true);
		expect(gate.paused).toBe(true);
		stream.emit({ lines: ["b"], type: "append" });
		stream.emit({ lines: ["c", "d"], type: "append" });
		expect(seen).toHaveLength(1);
		expect(gate.held).toBe(3);
		expect(held).toEqual([1, 3]);
		gate.setPaused(false);
		expect(seen.at(-1)).toEqual({ lines: ["b", "c", "d"], type: "append" });
		expect(gate.held).toBe(0);
		expect(held.at(-1)).toBe(0);
		stopHeld();
		stream.emit({ lines: ["e"], type: "append" });
		expect(seen.at(-1)).toEqual({ lines: ["e"], type: "append" });
	});

	test("a reset while paused replaces what was held", () => {
		const stream = source();
		const gate = new ConsoleGate(stream.subscribe);
		const seen: ConsoleStreamEvent[] = [];
		gate.subscribe((event) => seen.push(event));
		gate.setPaused(true);
		stream.emit({ lines: ["b"], type: "append" });
		stream.emit({ lines: ["x"], type: "reset" });
		expect(gate.held).toBe(0);
		stream.emit({ lines: ["y"], type: "append" });
		expect(gate.held).toBe(1);
		gate.setPaused(false);
		expect(seen.at(-1)).toEqual({ lines: ["x", "y"], type: "reset" });
	});

	test("a reset the user asked for shows at once and stays paused", () => {
		const stream = source();
		const gate = new ConsoleGate(stream.subscribe);
		const seen: ConsoleStreamEvent[] = [];
		const held: number[] = [];
		gate.subscribe((event) => seen.push(event));
		gate.onHeld((count) => held.push(count));
		gate.setPaused(true);
		stream.emit({ lines: ["b"], type: "append" });
		stream.emit({ lines: [], now: true, type: "reset" });
		expect(seen.at(-1)).toEqual({ lines: [], now: true, type: "reset" });
		expect(gate.paused).toBe(true);
		expect(gate.held).toBe(0);
		expect(held).toEqual([1, 0]);
		stream.emit({ lines: ["c"], type: "append" });
		expect(gate.held).toBe(1);
		expect(seen).toHaveLength(2);
		gate.setPaused(false);
		// Only what came after the clear is delivered.
		expect(seen.slice(2)).toEqual([{ lines: ["c"], type: "append" }]);
	});

	test("a view that joins during a pause still gets the buffer first", () => {
		const stream = source();
		const gate = new ConsoleGate(stream.subscribe);
		gate.setPaused(true);
		const seen: ConsoleStreamEvent[] = [];
		gate.subscribe((event) => seen.push(event));
		expect(seen).toEqual([{ lines: ["a"], type: "reset" }]);
		stream.emit({ lines: ["b"], type: "append" });
		expect(seen).toHaveLength(1);
	});
});
