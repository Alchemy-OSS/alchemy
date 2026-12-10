import { describe, expect, test } from "bun:test";

import {
	dueUnpaidWarning,
	UNPAID_GRACE_DAYS,
	UNPAID_WARNING_DAYS,
	unpaidDeletionAt,
	unpaidGraceOver,
	unpaidWarningText,
} from "./billing-grace";

const DAY_MS = 24 * 60 * 60_000;
const SINCE = new Date("2026-12-01T10:00:00.000Z");
const at = (days: number, extraMs = 0) =>
	new Date(SINCE.getTime() + days * DAY_MS + extraMs);

describe("unpaid grace period (money review #2)", () => {
	test("warns on the first day, half way and on the last day", () => {
		expect(UNPAID_WARNING_DAYS).toEqual([0, 7, UNPAID_GRACE_DAYS - 1]);
		expect(dueUnpaidWarning(SINCE, at(0), [])).toBe(0);
		expect(dueUnpaidWarning(SINCE, at(7, 1), [0])).toBe(7);
		expect(dueUnpaidWarning(SINCE, at(13), [0, 7])).toBe(13);
	});

	test("a warning already sent is never due again", () => {
		expect(dueUnpaidWarning(SINCE, at(3), [0])).toBeNull();
		expect(dueUnpaidWarning(SINCE, at(12), [0, 7])).toBeNull();
		expect(dueUnpaidWarning(SINCE, at(13, 5), [0, 7, 13])).toBeNull();
	});

	test("missed warnings are not sent late, only the latest one", () => {
		expect(dueUnpaidWarning(SINCE, at(8), [])).toBe(7);
		expect(dueUnpaidWarning(SINCE, at(13), [0])).toBe(13);
	});

	test("no warning once the grace period is over", () => {
		expect(dueUnpaidWarning(SINCE, at(UNPAID_GRACE_DAYS), [])).toBeNull();
	});

	test("the server is deleted exactly at the end of the grace period", () => {
		expect(unpaidDeletionAt(SINCE)).toEqual(at(UNPAID_GRACE_DAYS));
		expect(unpaidGraceOver(SINCE, at(UNPAID_GRACE_DAYS, -1))).toBe(false);
		expect(unpaidGraceOver(SINCE, at(UNPAID_GRACE_DAYS))).toBe(true);
	});

	test("the warning says what happens, the date and how to pay", () => {
		const { subject, text } = unpaidWarningText({
			backupRetentionDays: 14,
			deletionAt: at(UNPAID_GRACE_DAYS),
			payUrl: "https://app.test/servers/s1/settings",
			serverName: "Survival",
		});
		expect(subject).toContain("2026-12-15");
		expect(text).toContain("deleted for good");
		expect(text).toContain("keep it for 14 days");
		expect(text).toContain("https://app.test/servers/s1/settings");
		expect(text).not.toContain("\u2014");
	});

	test("without a final backup the warning says the files go with it", () => {
		const { text } = unpaidWarningText({
			backupRetentionDays: 0,
			deletionAt: at(UNPAID_GRACE_DAYS),
			payUrl: "https://app.test/pay",
			serverName: "Creative",
		});
		expect(text).toContain("cannot be restored");
		expect(text).not.toContain("final backup");
	});
});
