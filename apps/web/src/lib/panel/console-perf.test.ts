import { describe, expect, test } from "bun:test";

import {
	consoleSearchMatcher,
	filterConsoleEntries,
	formatLocalEcho,
	NARROW_CONSOLE_QUERY,
	SCREEN_READER_MODE_KEY,
	shouldPreloadTerminal,
} from "./console";
import { panelSocketEnabled } from "./live-socket";
import { PlainConsoleLines } from "./plain-console";

describe("panel socket opens with the server request", () => {
	test("it connects while the server record is still loading", () => {
		expect(panelSocketEnabled(undefined, null)).toBe(true);
		expect(panelSocketEnabled({ status: "active" }, null)).toBe(true);
	});

	test("it stays closed after a final refusal or for a deleted server", () => {
		expect(panelSocketEnabled(undefined, 401)).toBe(false);
		expect(panelSocketEnabled(undefined, 404)).toBe(false);
		expect(panelSocketEnabled({ status: "active" }, 403)).toBe(false);
		expect(panelSocketEnabled({ status: "deleted" }, null)).toBe(false);
	});
});

function fakeWindow(options: {
	narrow: boolean;
	screenReader?: boolean;
	storageThrows?: boolean;
}) {
	return {
		localStorage: {
			getItem: (key: string) => {
				if (options.storageThrows) {
					throw new Error("SecurityError");
				}
				return key === SCREEN_READER_MODE_KEY && options.screenReader
					? "1"
					: null;
			},
		},
		matchMedia: (query: string) => ({
			matches: query === NARROW_CONSOLE_QUERY && options.narrow,
		}),
	} as unknown as Window;
}

describe("terminal preload", () => {
	test("desktop browsers load the terminal early", () => {
		expect(shouldPreloadTerminal(fakeWindow({ narrow: false }))).toBe(true);
		expect(
			shouldPreloadTerminal(fakeWindow({ narrow: false, storageThrows: true }))
		).toBe(true);
	});

	test("phones, screen-reader mode and the server never load it early", () => {
		expect(shouldPreloadTerminal(fakeWindow({ narrow: true }))).toBe(false);
		expect(
			shouldPreloadTerminal(fakeWindow({ narrow: false, screenReader: true }))
		).toBe(false);
		expect(shouldPreloadTerminal(undefined)).toBe(false);
	});
});

const LEVELS = ["INFO", "WARN", "ERROR"] as const;
const line = (index: number) =>
	`\u001b[0m[12:00:00] [Server thread/${LEVELS[index % 3]}]: line ${index}`;

describe("plain console lines", () => {
	test("match a full re-filter of the socket buffer after every event", () => {
		const limit = 50;
		const matcher = consoleSearchMatcher("line 1", {
			caseSensitive: false,
			regex: false,
		});
		// One cache per view, so appends take the incremental path.
		const views = (
			[
				["all", null],
				["problems", null],
				["problems", matcher],
			] as const
		).map(([filter, search]) => ({
			filter,
			plain: new PlainConsoleLines(limit),
			search,
		}));
		let buffer: string[] = [];
		let total = 0;
		let next = 0;
		const nextLine = () => {
			const text = line(next);
			next += 1;
			return text;
		};
		const apply = (event: { lines: string[]; type: "reset" | "append" }) => {
			for (const view of views) {
				view.plain.apply(event);
			}
			const base = total - buffer.length;
			for (const { filter, plain, search } of views) {
				expect(plain.view("minecraft-java", filter, search)).toEqual(
					filterConsoleEntries(buffer, "minecraft-java", filter, search, base)
				);
			}
		};
		const reset = (lines: string[]) => {
			buffer = lines.slice(-limit);
			total = buffer.length;
			apply({ lines: buffer, type: "reset" });
		};
		const append = (count: number) => {
			const lines = Array.from({ length: count }, () => nextLine());
			lines.push("");
			buffer = buffer.concat(lines).slice(-limit);
			total += lines.length;
			apply({ lines, type: "append" });
		};
		reset(Array.from({ length: 30 }, () => nextLine()));
		append(1);
		append(7);
		// Past the buffer cap: the oldest lines leave the view too.
		append(40);
		append(3);
		reset([]);
		append(2);
		reset([formatLocalEcho("say hi"), nextLine()]);
		append(60);
	});

	test("the view keeps its array while nothing visible changed", () => {
		const plain = new PlainConsoleLines(100);
		plain.apply({ lines: [line(0), line(1)], type: "reset" });
		const first = plain.view("minecraft-java", "problems", null);
		expect(first.map((entry) => entry.text)).toEqual([
			"[12:00:00] [Server thread/WARN]: line 1",
		]);
		// An INFO line does not match "problems": no new array, no render.
		plain.apply({ lines: [line(3)], type: "append" });
		expect(plain.view("minecraft-java", "problems", null)).toBe(first);
		plain.apply({ lines: [line(4)], type: "append" });
		const second = plain.view("minecraft-java", "problems", null);
		expect(second).not.toBe(first);
		expect(second.at(-1)).toEqual({
			id: 3,
			text: "[12:00:00] [Server thread/WARN]: line 4",
		});
	});
});
