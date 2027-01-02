import { expect } from "@playwright/test";

import { isRunning, waitForServer } from "../../src/lib/servers";
import { pay } from "../../src/polar/checkout-page";
import {
	createPaidServer,
	replay,
	serverRecord,
	test,
	WEBHOOK_TIMEOUT_MS,
} from "../../src/polar/scenario";

test("a plan set to end stays so when an older webhook of it arrives again (#268)", async ({
	account: _account,
	api,
	page,
	polar,
}) => {
	const { checkoutUrl, id } = await createPaidServer(api, "spark");
	await page.goto(checkoutUrl);
	await pay(page, polar);
	await waitForServer(api, id, isRunning, "running");
	const { id: subscriptionId } = await polar.subscription(id);

	// What the customer portal does when the owner ends the plan.
	await polar.endAtPeriodEnd(subscriptionId);
	await waitForServer(
		api,
		id,
		(server) => server?.billing.cancelAtPeriodEnd === true,
		"shows that its plan ends",
		WEBHOOK_TIMEOUT_MS
	);

	// From before: it says that the subscription goes on.
	await replay(
		polar,
		(delivery) =>
			delivery.subscriptionId === subscriptionId &&
			delivery.cancelAtPeriodEnd === false
	);
	expect((await api.server(id))?.billing.cancelAtPeriodEnd).toBe(true);
	expect((await serverRecord(id)).billing.endingSubscriptionId).toBe(
		subscriptionId
	);
	expect(await polar.subscription(id)).toMatchObject({
		cancel_at_period_end: true,
		status: "active",
	});
});
