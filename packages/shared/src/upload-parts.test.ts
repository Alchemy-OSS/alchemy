import { describe, expect, test } from "bun:test";

import {
	planUpload,
	UPLOAD_PART_MAX_BYTES,
	UPLOAD_REQUEST_MAX_BYTES,
	UPLOAD_REQUEST_MAX_FILES,
} from "./upload-parts";

const CLOUDFLARE_LIMIT = 100_000_000;
const file = (name: string, size: number) => ({ name, size });

describe("planUpload (#295)", () => {
	test("no request comes near what the edge refuses", () => {
		expect(UPLOAD_REQUEST_MAX_BYTES).toBeLessThan(CLOUDFLARE_LIMIT * 0.95);
		expect(UPLOAD_PART_MAX_BYTES).toBeLessThan(CLOUDFLARE_LIMIT);
	});

	test("small files go together, a large one in parts, in the given order", () => {
		const a = file("a", 10);
		const b = file("b", 20);
		const big = file("big", UPLOAD_REQUEST_MAX_BYTES + 1);
		const c = file("c", 0);
		expect(planUpload([a, b, big, c])).toEqual([
			{ files: [a, b] },
			{ inParts: big },
			{ files: [c] },
		]);
	});

	test("files that are too large together are split over requests", () => {
		const half = file("half", UPLOAD_REQUEST_MAX_BYTES / 2);
		const one = file("one", 1);
		expect(planUpload([half, half, one])).toEqual([
			{ files: [half, half] },
			{ files: [one] },
		]);
	});

	test("one request holds at most the files the API takes", () => {
		const many = Array.from({ length: UPLOAD_REQUEST_MAX_FILES + 1 }, (_, i) =>
			file(`f${i}`, 1)
		);
		expect(
			planUpload(many).map((step) => ("files" in step ? step.files.length : 0))
		).toEqual([UPLOAD_REQUEST_MAX_FILES, 1]);
	});

	test("no files, no requests", () => {
		expect(planUpload([])).toEqual([]);
	});
});
