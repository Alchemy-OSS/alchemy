import { describe, expect, test } from "bun:test";

import {
	isReplyFrom,
	SPLIT_MAX_BYTES,
	SPLIT_MAX_IDS,
	SplitReassembler,
} from "../src/query/a2s";

/**
 * LOW-4: split A2S replies are reassembled for at most {@link SPLIT_MAX_IDS}
 * ids and {@link SPLIT_MAX_BYTES} buffered bytes at once, and a reply only
 * counts when it comes from the queried address and port.
 */

/** One part of a split reply: `FE FF FF FF | id | total | number | size | payload`. */
function part(id: number, total: number, index: number, payload: Uint8Array) {
	const header = new DataView(new ArrayBuffer(12));
	header.setUint32(0, 0xff_ff_ff_fe, true);
	header.setUint32(4, id, true);
	header.setUint8(8, total);
	header.setUint8(9, index);
	header.setUint16(10, 1248, true);
	return Uint8Array.from([...new Uint8Array(header.buffer), ...payload]);
}

const reply = Uint8Array.from([0xff, 0xff, 0xff, 0xff, 0x44, 0]);

describe("A2S split reassembly limits", () => {
	test("a fifth split id is dropped while four are pending", () => {
		const splits = new SplitReassembler();
		for (let id = 1; id <= SPLIT_MAX_IDS; id += 1) {
			expect(splits.push(part(id, 2, 0, reply), 0)).toBeNull();
		}
		expect(splits.pending).toBe(SPLIT_MAX_IDS);
		const extra = SPLIT_MAX_IDS + 1;
		expect(splits.push(part(extra, 2, 0, reply), 0)).toBeNull();
		expect(splits.push(part(extra, 2, 1, new Uint8Array(0)), 0)).toBeNull();
		expect(splits.pending).toBe(SPLIT_MAX_IDS);
		// A pending id still completes.
		expect(splits.push(part(1, 2, 1, new Uint8Array(0)), 0)).toEqual(reply);
		expect(splits.pending).toBe(SPLIT_MAX_IDS - 1);
	});

	test("buffered bytes stay under 1 MB and are released", () => {
		expect(SPLIT_MAX_BYTES).toBe(1024 * 1024);
		const splits = new SplitReassembler(100);
		const big = new Uint8Array(60_000);
		let kept = 0;
		for (let id = 1; id <= SPLIT_MAX_IDS; id += 1) {
			for (let index = 0; index < 15; index += 1) {
				splits.push(part(id, 16, index, big), 0);
				kept = splits.bufferedBytes;
				expect(kept).toBeLessThanOrEqual(SPLIT_MAX_BYTES);
			}
		}
		expect(kept).toBeGreaterThan(SPLIT_MAX_BYTES - big.length);
		// The same part sent twice is not counted twice.
		const before = splits.bufferedBytes;
		splits.push(part(1, 16, 0, big), 0);
		expect(splits.bufferedBytes).toBe(before);
		// Expired entries give their bytes back.
		splits.push(part(9, 2, 0, reply), 1000);
		expect(splits.bufferedBytes).toBe(reply.length);
		expect(splits.pending).toBe(1);
	});
});

describe("A2S reply sender", () => {
	const target = { address: "203.0.113.7", port: 27_015 };

	test("needs the queried address and port", () => {
		expect(isReplyFrom(target, { address: "203.0.113.7", port: 27_015 })).toBe(
			true
		);
		expect(
			isReplyFrom(target, { address: "::ffff:203.0.113.7", port: 27_015 })
		).toBe(true);
		expect(isReplyFrom(target, { address: "203.0.113.8", port: 27_015 })).toBe(
			false
		);
		expect(isReplyFrom(target, { address: "203.0.113.7", port: 27_016 })).toBe(
			false
		);
		expect(
			isReplyFrom(
				{ address: "2001:DB8::1", port: 27_015 },
				{ address: "2001:db8::1", port: 27_015 }
			)
		).toBe(true);
	});
});
