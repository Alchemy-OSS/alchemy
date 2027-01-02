/**
 * The e2e stack (`src/stack/main.ts`) with subscription billing on, against
 * Polar's sandbox. playwright.polar.config.ts starts it.
 *
 * Small is the sandbox's own product, found by its metadata: it is metered, so
 * its first order is $0. Medium and Large are fixed-price products of this
 * run, so that there is money to charge and to refund.
 *
 * The webhook's secret stays in this process and the API's; it is not printed,
 * not even to mask it, because Playwright puts a prefix before each line and
 * GitHub would not see the command.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";

import { planInLocation } from "@alchemy/shared/location-prices";
import { PLANS } from "@alchemy/shared/plans";

import { OPEN_LOCATION } from "../lib/locations";
import { setBilling } from "../stack/env";
import { PolarSandbox } from "./api";
import { startRelay, WEBHOOK_PATH } from "./relay";
import { type PolarSetup, SETUP_FILE, STATE_DIR } from "./run";
import { openTunnel } from "./tunnel";

const polar = new PolarSandbox();
// The web app and the tunnel start from here and have no use for it.
PolarSandbox.forgetToken();

function createPlanProduct(plan: (typeof PLANS)["blaze" | "ember"]) {
	return polar.createProduct(
		`Alchemy e2e ${plan.name}`,
		planInLocation(plan, OPEN_LOCATION).priceMonthlyCents
	);
}

rmSync(STATE_DIR, { force: true, recursive: true });
mkdirSync(STATE_DIR, { recursive: true });

const products: PolarSetup["products"] = {
	blaze: await createPlanProduct(PLANS.blaze),
	ember: await createPlanProduct(PLANS.ember),
	spark: await polar.planProduct("spark"),
};
writeFileSync(SETUP_FILE, JSON.stringify({ products } satisfies PolarSetup));

const relay = startRelay();
const tunnel = await openTunnel(relay.port);
const secret = await polar.createWebhook(`${tunnel}${WEBHOOK_PATH}`);
relay.acceptSecret(secret);

setBilling({
	BILLING_MODE: "subscription",
	POLAR_ACCESS_TOKEN: polar.token,
	POLAR_PRODUCTS: JSON.stringify(products),
	POLAR_SERVER: "sandbox",
	POLAR_WEBHOOK_SECRET: secret,
});
await import("../stack/main");
