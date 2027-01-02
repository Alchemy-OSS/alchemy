import { test } from "@playwright/test";

import { checkDocsDesktop, checkDocsTabs } from "../../src/lib/docs-tabs";

test("the docs' tabs slide on a phone", async ({ page }) => {
	await checkDocsTabs(page);
});

test("the docs' tabs on a desktop", async ({ page }) => {
	await checkDocsDesktop(page);
});
