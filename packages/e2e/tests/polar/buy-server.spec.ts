import { expect } from "@playwright/test";

import {
	isRunning,
	PROVISION_TIMEOUT_MS,
	waitForServer,
} from "../../src/lib/servers";
import { walkToConfigureStep } from "../../src/lib/wizard";
import { pay } from "../../src/polar/checkout-page";
import { readSetup } from "../../src/polar/run";
import { serverRecord, test } from "../../src/polar/scenario";

test("buying a server: paid on Polar's page, it runs and its subscription is active", async ({
	account: _account,
	api,
	page,
	polar,
}, testInfo) => {
	await walkToConfigureStep(page);
	await page.getByLabel("Server name").fill("e2e-polar");
	await page
		.getByRole("checkbox", { name: /Minecraft End User License Agreement/ })
		.check();
	await page
		.getByRole("button", { name: "Continue to checkout" })
		.last()
		.click();
	await pay(page, polar);

	const id = new URL(page.url()).searchParams.get("serverId") ?? "";
	await expect(
		page.getByRole("heading", { name: "Your server is ready" })
	).toBeVisible({ timeout: 2 * PROVISION_TIMEOUT_MS });
	await page.screenshot({ path: testInfo.outputPath("paid.png") });
	const server = await waitForServer(api, id, isRunning, "running");
	expect(server?.planId).toBe("spark");

	const subscription = await polar.subscription(id);
	expect(subscription).toMatchObject({
		cancel_at_period_end: false,
		metadata: { planId: "spark", serverId: id, slug: server?.slug },
		product_id: readSetup().products.spark,
		status: "active",
	});
	expect((await serverRecord(id)).billing.subscriptionId).toBe(subscription.id);
	// Metered: the first order is $0, usage is charged at the period's end.
	expect(await polar.orders(subscription.id)).toEqual([
		expect.objectContaining({ paid: true, total_amount: 0 }),
	]);
});
