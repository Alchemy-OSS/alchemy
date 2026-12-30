import { describe, expect, test } from "bun:test";

import { ApiRequestError } from "@/lib/api-request";
import type { TransferItem } from "./files-ops";
import {
	clipboardAfterPaste,
	leftPaths,
	runTransfer,
	transferProblem,
} from "./transfer-run";

const item = (name: string): TransferItem => ({
	from: name,
	to: `plugins/${name}`,
});
const refused = (status: number, message: string, code = "refused") =>
	new ApiRequestError(status, code, message);

/** Answers each item with the errors listed for it, then accepts it. */
function api(answers: Record<string, unknown[]>) {
	const sent: string[] = [];
	const slept: number[] = [];
	return {
		send: (entry: TransferItem): Promise<unknown> => {
			sent.push(entry.from);
			const error = answers[entry.from]?.shift();
			return error === undefined ? Promise.resolve() : Promise.reject(error);
		},
		sent,
		sleep: (ms: number): Promise<void> => {
			slept.push(ms);
			return Promise.resolve();
		},
		slept,
	};
}

describe("runTransfer", () => {
	const items = ["a.jar", "b.jar", "c.jar"].map(item);

	test("goes on past an item that cannot be done", async () => {
		const { send, sleep } = api({ "b.jar": [refused(409, "Already exists.")] });
		const result = await runTransfer(items, send, sleep);
		expect(result.done.map((entry) => entry.from)).toEqual(["a.jar", "c.jar"]);
		expect(result.stopped).toBeNull();
		expect(leftPaths(result)).toEqual(["b.jar"]);
		expect(transferProblem(result)).toBe("b.jar: Already exists.");
	});

	test("stops on an error that hits every item", async () => {
		const { send, sent, sleep } = api({
			"a.jar": [refused(404, "Not found")],
			"b.jar": [refused(503, "The server is offline")],
		});
		const result = await runTransfer(items, send, sleep);
		expect(sent).toEqual(["a.jar", "b.jar"]);
		expect(result.done).toEqual([]);
		expect(leftPaths(result)).toEqual(["a.jar", "b.jar", "c.jar"]);
		expect(transferProblem(result)).toBe(
			"a.jar: Not found. Stopped at b.jar: The server is offline."
		);
	});

	test("a server that is gone stops the run", async () => {
		const { send, sent, sleep } = api({
			"a.jar": [refused(404, "Server not found", "server_not_found")],
		});
		await runTransfer(items, send, sleep);
		expect(sent).toEqual(["a.jar"]);
	});

	test("waits when there are too many requests, then sends the same item", async () => {
		const { send, sent, sleep, slept } = api({
			"b.jar": [
				new ApiRequestError(429, "rate_limited", "Slow down", {
					retryAfterSeconds: 2,
				}),
			],
		});
		const result = await runTransfer(items, send, sleep);
		expect(sent).toEqual(["a.jar", "b.jar", "b.jar", "c.jar"]);
		expect(slept).toEqual([2000]);
		expect(leftPaths(result)).toEqual([]);
	});

	test("names a few refused items and counts the rest", async () => {
		const names = ["a", "b", "c", "d", "e"];
		const { send, sleep } = api(
			Object.fromEntries(names.map((name) => [name, [refused(409, "Taken")]]))
		);
		const result = await runTransfer(names.map(item), send, sleep);
		expect(transferProblem(result)).toBe(
			"a: Taken. b: Taken. c: Taken. 2 more did not work."
		);
	});
});

describe("clipboardAfterPaste", () => {
	const cut = { mode: "move" as const, paths: ["a", "b"] };

	test("a finished cut empties it, a copy can be pasted again", () => {
		const copied = { mode: "copy" as const, paths: ["a", "b"] };
		expect(clipboardAfterPaste(cut, { left: [], ok: true })).toBeNull();
		expect(clipboardAfterPaste(copied, { left: [], ok: true })).toEqual(copied);
	});

	test("keeps only what is left", () => {
		expect(clipboardAfterPaste(cut, { left: ["b"], ok: false })).toEqual({
			mode: "move",
			paths: ["b"],
		});
	});
});
