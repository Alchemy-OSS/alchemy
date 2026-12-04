import { LocationIdSchema, PlanIdSchema } from "@alchemy/shared/plans";

import { blank, truthy } from "./config-values";
import type { CoercedEnvSchema } from "./env";
import type { StockPair } from "./lib/hetzner-availability";

/**
 * v5 e2e seams (H12), refused in production: a JSON mail sink, private
 * notification hosts, the `/api/_test/*` routes and plan × location pairs
 * reported sold out.
 */
export interface E2eConfig {
	allowPrivateHosts: boolean;
	mailSinkUrl: string | null;
	/** `E2E_SOLD_OUT`: pairs reported sold out on top of the stock source. */
	soldOut: StockPair[];
	testRoutes: boolean;
}

/**
 * `E2E_SOLD_OUT` ("blaze@fsn1,ember@nbg1") as plan × location pairs. An
 * unknown plan or location fails the boot, so a typo never passes as
 * "in stock".
 */
export function parseSoldOutPairs(
	value: string | undefined | null
): StockPair[] {
	return (value ?? "")
		.split(",")
		.map((entry) => entry.trim())
		.filter(Boolean)
		.map((entry) => {
			const [planId, location, extra] = entry.split("@");
			const plan = PlanIdSchema.safeParse(planId);
			const where = LocationIdSchema.safeParse(location);
			if (extra !== undefined || !plan.success || !where.success) {
				throw new Error(
					`E2E_SOLD_OUT entry "${entry}" is not <plan>@<location> (for example blaze@fsn1)`
				);
			}
			return { location: where.data, planId: plan.data };
		});
}

/** v5 e2e seams; any of them set in production fails the boot. */
export function parseE2eConfig(
	env: Pick<
		CoercedEnvSchema,
		| "E2E_MAIL_SINK_URL"
		| "E2E_SOLD_OUT"
		| "E2E_TEST_ROUTES"
		| "NODE_ENV"
		| "NOTIFY_ALLOW_PRIVATE_HOSTS"
	>
): E2eConfig {
	const e2e = {
		allowPrivateHosts: truthy(env.NOTIFY_ALLOW_PRIVATE_HOSTS),
		mailSinkUrl: blank(env.E2E_MAIL_SINK_URL),
		soldOut: parseSoldOutPairs(env.E2E_SOLD_OUT),
		testRoutes: truthy(env.E2E_TEST_ROUTES),
	};
	if (
		env.NODE_ENV === "production" &&
		(e2e.allowPrivateHosts ||
			e2e.mailSinkUrl ||
			e2e.testRoutes ||
			e2e.soldOut.length > 0)
	) {
		throw new Error(
			"E2E_MAIL_SINK_URL, E2E_SOLD_OUT, NOTIFY_ALLOW_PRIVATE_HOSTS and E2E_TEST_ROUTES are test seams and refused when NODE_ENV=production"
		);
	}
	return e2e;
}
