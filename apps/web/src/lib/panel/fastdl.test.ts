import { describe, expect, test } from "bun:test";

import { FASTDL_SKIP_REASONS, type FastDlDto } from "@alchemy/shared/fastdl";
import { isReleased } from "@alchemy/shared/release";

import {
	fastDlOffered,
	fastDlPollMs,
	fastDlStatusText,
	fastDlVisible,
	skipReasonText,
} from "./fastdl";

const DTO: FastDlDto = {
	enabled: true,
	fileCount: 2,
	lastError: null,
	lastSyncAt: "2026-01-05T09:00:00.000Z",
	limits: {
		maxFileBytes: 256 * 1024 ** 2,
		maxFiles: 2000,
		maxTotalBytes: 5 * 1024 ** 3,
	},
	skipped: [],
	skippedCount: 0,
	sourceBytes: 4096,
	state: "ready",
	storedBytes: 2048,
	unavailable: null,
	url: "https://api.example.com/fastdl/key/",
};
const time = (value: string | null) => `<${value}>`;

describe("fast downloads card", () => {
	test("is offered only once released, and only for Source games", () => {
		expect(fastDlOffered("tf2")).toBe(isReleased("fastdl"));
		expect(fastDlOffered("minecraft-java")).toBe(false);
	});

	test("hides where the owner can do nothing about it", () => {
		const off = { ...DTO, enabled: false };
		expect(fastDlVisible(off)).toBe(true);
		expect(fastDlVisible({ ...off, unavailable: "trial" })).toBe(true);
		expect(fastDlVisible({ ...off, unavailable: "storage" })).toBe(false);
		expect(fastDlVisible({ ...DTO, unavailable: "storage" })).toBe(true);
	});

	test("asks again only while files are copied", () => {
		expect(fastDlPollMs({ ...DTO, state: "syncing" })).toBeGreaterThan(0);
		expect(fastDlPollMs(DTO)).toBe(false);
		expect(fastDlPollMs(undefined)).toBe(false);
	});

	test("says where the copies are", () => {
		expect(fastDlStatusText(DTO, time)).toBe(
			"2 files ready, 2 KB to download. Last checked <2026-01-05T09:00:00.000Z>."
		);
		expect(
			fastDlStatusText({ ...DTO, fileCount: 1, state: "syncing" }, time)
		).toBe("Copying new and changed files. 1 file ready so far.");
		expect(fastDlStatusText({ ...DTO, fileCount: 0 }, time)).toContain(
			"No custom files found yet"
		);
		expect(
			fastDlStatusText({ ...DTO, lastError: "Broken.", state: "error" }, time)
		).toBe("Broken.");
	});

	test("explains every reason a file is skipped", () => {
		const texts = FASTDL_SKIP_REASONS.map((reason) =>
			skipReasonText(reason, DTO.limits)
		);
		expect(new Set(texts).size).toBe(FASTDL_SKIP_REASONS.length);
		expect(skipReasonText("too_large", DTO.limits)).toBe("larger than 256 MB");
		expect(skipReasonText("limit", DTO.limits)).toContain("5 GB");
	});
});
