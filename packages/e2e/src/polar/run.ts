import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { E2E_PACKAGE_ROOT } from "../stack/config";

/**
 * What the parts of a Polar sandbox run share: the launcher (`main.ts`), the
 * webhook relay, the specs and the clean-up. No secret is in these files.
 */

const RUN_ID = /^[a-z0-9-]{1,40}$/;

function runTag(): string {
	const id = process.env.E2E_POLAR_RUN || "local";
	if (!RUN_ID.test(id)) {
		throw new Error(
			"E2E_POLAR_RUN may hold lower-case letters, digits and - only"
		);
	}
	return `polar-${id}`;
}

/** Names everything the run makes in Polar. */
export const RUN_TAG = runTag();

/**
 * How the address of every buyer of this run starts. `uniqueEmail` builds it
 * from the Playwright project's name, which is the run's tag.
 */
export const BUYER_PREFIX = `e2e-${RUN_TAG}-`;

/** Kept outside `.stack/logs`, which the stack empties when it starts. */
export const STATE_DIR = join(E2E_PACKAGE_ROOT, ".stack", "polar");
export const SETUP_FILE = join(STATE_DIR, "setup.json");
export const DELIVERIES_FILE = join(STATE_DIR, "deliveries.jsonl");

const SetupSchema = z.object({
	/** Polar product id of each plan. */
	products: z.object({
		blaze: z.string(),
		ember: z.string(),
		spark: z.string(),
	}),
});
export type PolarSetup = z.infer<typeof SetupSchema>;

export function readSetup(): PolarSetup {
	return SetupSchema.parse(JSON.parse(readFileSync(SETUP_FILE, "utf8")));
}

const DeliverySchema = z.object({
	/** Status the API answered in the end. */
	answer: z.number(),
	/** Whether the subscription was set to end; null for an order. */
	cancelAtPeriodEnd: z.boolean().nullable(),
	eventId: z.string(),
	/** The API took it only after the relay signed it again. */
	resigned: z.boolean(),
	subscriptionId: z.string().nullable(),
	type: z.string(),
});
export type Delivery = z.infer<typeof DeliverySchema>;

/** The run's webhooks that reached the API so far, oldest first. */
export function readDeliveries(): Delivery[] {
	if (!existsSync(DELIVERIES_FILE)) {
		return [];
	}
	return readFileSync(DELIVERIES_FILE, "utf8")
		.split("\n")
		.filter(Boolean)
		.map((line) => DeliverySchema.parse(JSON.parse(line)));
}
