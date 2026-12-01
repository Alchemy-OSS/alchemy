import { describe, expect, test } from "bun:test";

import {
	MAX_REJECTED_ATTEMPTS,
	reportBatch,
	writtenOff,
} from "../src/billing/polar-report";

/**
 * The Polar report policy both usage meters share: a batch per call, one
 * item per call after a 4xx so a bad event cannot hold the others back, a
 * stop when Polar cannot be reached, and the write-off of an item Polar
 * keeps refusing on its own.
 */

const rejected = Object.assign(new Error("invalid"), { statusCode: 422 });
const down = Object.assign(new Error("bad gateway"), { statusCode: 502 });

function ports(fail: (items: string[]) => unknown) {
	const sent: string[][] = [];
	const failures: { items: string[]; rejectedAlone: boolean }[] = [];
	return {
		failures,
		ports: {
			failed: (items: string[], _error: unknown, rejectedAlone: boolean) => {
				failures.push({ items, rejectedAlone });
				return Promise.resolve();
			},
			send: (items: string[]) => {
				const error = fail(items);
				if (error) {
					return Promise.reject(error);
				}
				sent.push(items);
				return Promise.resolve(items.length);
			},
		},
		sent,
	};
}

describe("reporting a batch to Polar", () => {
	test("a batch Polar accepts is one call", async () => {
		const { ports: p, sent } = ports(() => null);
		expect(await reportBatch(["a", "b"], p)).toEqual({
			sent: 2,
			unreachable: false,
		});
		expect(sent).toEqual([["a", "b"]]);
	});

	test("a refused batch is sent one item at a time; only the bad one fails", async () => {
		const {
			failures,
			ports: p,
			sent,
		} = ports((items) => (items.includes("bad") ? rejected : null));
		expect(await reportBatch(["a", "bad", "c"], p)).toEqual({
			sent: 2,
			unreachable: false,
		});
		expect(sent).toEqual([["a"], ["c"]]);
		expect(failures).toEqual([{ items: ["bad"], rejectedAlone: true }]);
	});

	test("an unreachable Polar stops the report and fails the batch as a whole", async () => {
		const { failures, ports: p } = ports(() => down);
		expect(await reportBatch(["a", "b"], p)).toEqual({
			sent: 0,
			unreachable: true,
		});
		expect(failures).toEqual([{ items: ["a", "b"], rejectedAlone: false }]);
	});

	test("an item refused on its own is written off at its last allowed try", () => {
		expect(writtenOff(MAX_REJECTED_ATTEMPTS - 1, true)).toBe(true);
		expect(writtenOff(MAX_REJECTED_ATTEMPTS - 2, true)).toBe(false);
		expect(writtenOff(MAX_REJECTED_ATTEMPTS, false)).toBe(false);
	});
});
