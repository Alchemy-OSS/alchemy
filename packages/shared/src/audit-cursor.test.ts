import { describe, expect, test } from "bun:test";

import { AccountAuditQuerySchema } from "./account-security";
import { formatAuditCursor, parseAuditCursor } from "./audit-cursor";

const TIME = "2026-12-23T20:05:00.123Z";
const ID = "65f0c0ffee0000000000abcd";

describe("audit log cursor (#273)", () => {
	test("carries the time and the id of the last entry", () => {
		const cursor = formatAuditCursor({ createdAt: new Date(TIME), id: ID });
		expect(cursor).toBe(`${TIME}_${ID}`);
		expect(parseAuditCursor(cursor)).toEqual({ at: new Date(TIME), id: ID });
		expect(AccountAuditQuerySchema.parse({ before: cursor }).before).toBe(
			cursor
		);
	});

	test("an old link with the time alone still works", () => {
		expect(parseAuditCursor(TIME)).toEqual({ at: new Date(TIME), id: null });
		expect(AccountAuditQuerySchema.parse({ before: TIME }).before).toBe(TIME);
	});

	test("refuses anything else", () => {
		for (const before of [
			"",
			"yesterday",
			ID,
			`yesterday_${ID}`,
			`${TIME}_`,
			`${TIME}_not-an-id`,
			`${TIME}_${ID}_${ID}`,
			`2026-13-45T20:05:00.000Z_${ID}`,
		]) {
			expect(parseAuditCursor(before)).toBeNull();
			expect(AccountAuditQuerySchema.safeParse({ before }).success).toBe(false);
		}
	});
});
