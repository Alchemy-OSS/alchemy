import { describe, expect, test } from "bun:test";

import {
	BackupFetchParamsSchema,
	BackupUploadResultSchema,
} from "./backups-offsite";

/**
 * #189: the exclude list of a backup goes with its offsite copy. Both fields
 * are optional, so an older agent and an older API keep working.
 */

const EXCLUDE = { patterns: ["*.bak"], presets: ["logs"] };
const UPLOADED = { parts: [{ etag: '"e"', partNumber: 1 }], sizeBytes: 4 };
const FETCH = {
	createdAt: 1,
	id: "bk_a",
	name: "Nightly",
	sizeBytes: 4,
	url: "https://bucket.example.test/a",
};

describe("the exclude list of an offsite copy", () => {
	test("is optional in the upload result", () => {
		expect(BackupUploadResultSchema.parse(UPLOADED).exclude).toBeUndefined();
		const result = BackupUploadResultSchema.parse({
			...UPLOADED,
			exclude: EXCLUDE,
		});
		expect(result.exclude as unknown).toEqual(EXCLUDE);
	});

	test("never fails an upload that is done", () => {
		const result = BackupUploadResultSchema.parse({
			...UPLOADED,
			exclude: { patterns: [], presets: ["a-preset-of-tomorrow"] },
		});
		expect(result.exclude).toBeUndefined();
		expect(result.sizeBytes).toBe(4);
	});

	test("is optional in the params of a download", () => {
		expect(BackupFetchParamsSchema.parse(FETCH).exclude).toBeUndefined();
		const params = BackupFetchParamsSchema.parse({
			...FETCH,
			exclude: EXCLUDE,
		});
		expect(params.exclude as unknown).toEqual(EXCLUDE);
	});
});
