import { describe, expect, test } from "bun:test";
import type { ServerSocketMessage } from "@alchemy/shared/api";

import { ServerBus } from "../src/realtime/bus";
import {
	type ConsoleSeedDeps,
	mergeSeed,
	seedConsoleFromAgent,
} from "../src/tunnel/console-seed";

const SERVER = "s1";

function rig() {
	const bus = new ServerBus();
	const answers: ((lines: string[]) => void)[] = [];
	const deps: ConsoleSeedDeps = {
		bus,
		hub: {
			call: (() =>
				new Promise<{ lines: string[] }>((resolve) => {
					answers.push((lines) => resolve({ lines }));
				})) as unknown as ConsoleSeedDeps["hub"]["call"],
		},
		store: {
			findById: (() =>
				Promise.resolve({
					name: "server",
				})) as unknown as ConsoleSeedDeps["store"]["findById"],
			fullDto: ((doc: unknown) =>
				doc) as unknown as ConsoleSeedDeps["store"]["fullDto"],
		},
	};
	const frames: ServerSocketMessage[] = [];
	const watch = () => bus.subscribe(SERVER, (frame) => frames.push(frame));
	return { answers, bus, deps, frames, watch };
}

describe("console history after an API start", () => {
	test("lines that arrive first do not hide the older ones", async () => {
		const { answers, bus, deps, frames, watch } = rig();
		watch();
		bus.appendConsole(SERVER, ["three"]);
		const seeding = seedConsoleFromAgent(deps, SERVER);
		bus.appendConsole(SERVER, ["four"]);
		answers[0]?.(["one", "two", "three", "four"]);
		await seeding;
		expect(bus.consoleTail(SERVER)).toEqual(["one", "two", "three", "four"]);
		// The open console gets the whole scrollback again.
		expect(frames.map((frame) => frame.type)).toEqual([
			"console",
			"console",
			"init",
		]);
		expect(frames.at(-1)).toMatchObject({
			consoleLines: ["one", "two", "three", "four"],
		});
	});

	test("the agent is asked once, and again after the lines were dropped", async () => {
		const { answers, bus, deps } = rig();
		const first = seedConsoleFromAgent(deps, SERVER);
		answers[0]?.(["one"]);
		await first;
		await seedConsoleFromAgent(deps, SERVER);
		expect(answers).toHaveLength(1);
		bus.evict(SERVER);
		const second = seedConsoleFromAgent(deps, SERVER);
		expect(answers).toHaveLength(2);
		answers[1]?.(["one", "two"]);
		await second;
		expect(bus.consoleTail(SERVER)).toEqual(["one", "two"]);
	});

	test("open consoles get no frame when there is nothing older", async () => {
		const { answers, bus, deps, frames, watch } = rig();
		watch();
		bus.appendConsole(SERVER, ["one"]);
		const seeding = seedConsoleFromAgent(deps, SERVER);
		answers[0]?.(["one"]);
		await seeding;
		expect(frames.map((frame) => frame.type)).toEqual(["console"]);
	});
});

describe("mergeSeed", () => {
	test("keeps every line once", () => {
		expect(mergeSeed(["a", "b"], [])).toEqual(["a", "b"]);
		expect(mergeSeed(["a", "b", "b"], ["b"])).toEqual(["a", "b", "b"]);
		// "c" is still on its way as an event of its own.
		expect(mergeSeed(["a", "b", "c"], ["b"])).toEqual(["a", "b"]);
		expect(mergeSeed(["b"], ["a", "b"])).toEqual(["a", "b"]);
		expect(mergeSeed(["x", "y"], ["z"])).toEqual(["x", "y"]);
	});
});
