/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { EXPORT_LIMIT_TEXT } from "./account-data";
import { AUDIT_CSV_LIMIT_TEXT } from "./account-security";

describe("limits shown with the download buttons (#222)", () => {
	test("name the number of entries", () => {
		expect(EXPORT_LIMIT_TEXT).toBe(
			"It has your newest 5,000 activity entries."
		);
		expect(AUDIT_CSV_LIMIT_TEXT).toBe("The CSV has the newest 10,000 entries.");
	});
});
