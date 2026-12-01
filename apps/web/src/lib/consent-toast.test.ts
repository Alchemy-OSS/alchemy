/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { LEGAL_VERSION } from "@alchemy/shared/legal";

import { consentBannerTitle, consentNotice } from "./account-data";

describe("terms toast", () => {
	const consent = {
		currentVersion: LEGAL_VERSION,
		required: true,
		termsAcceptedAt: null,
		termsVersion: "2026-01-01",
	};
	const pending = { consent };
	test("the toast's review button opens the dialog on every page", () => {
		for (const pathname of ["/legal/terms", "/account/data", "/dashboard"]) {
			expect(
				consentNotice({
					account: pending,
					dismissed: true,
					pathname,
					reviewing: true,
				})
			).toBe("dialog");
		}
		expect(
			consentNotice({
				account: { consent: { ...consent, required: false } },
				dismissed: false,
				pathname: "/legal/terms",
				reviewing: true,
			})
		).toBeNull();
		expect(consentBannerTitle("updated")).toBe("Updated terms");
		expect(consentBannerTitle("first")).toBe("Our terms");
	});
});
