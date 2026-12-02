import type { SitePaymentMethod } from "@alchemy/shared/sites";

/**
 * The one place the website add-on talks to billing. The add-ons catalog
 * owns the real port (`AddonPayment` in `apps/server/src/addons/payment.ts`:
 * pay with the plan through Polar, or from the credit wallet). It is not on
 * this branch, so the default here answers "not connected". When the
 * branches are stacked, replace {@link notConnectedSitesBilling} with an
 * adapter that calls `AddonPayment` for the add-on id `website`; nothing
 * else in the site code changes.
 */

export interface SitesBillingRequest {
	payWith: SitePaymentMethod;
	serverId: string;
	/** The user who asked (holds the `billing` permission on the server). */
	userId: string;
}

export type SitesBillingResult =
	/** The add-on is now billed for this server. */
	| { status: "started" }
	/** No payment port is wired in. */
	| { status: "not_connected" }
	/** The payment port refused; `message` is shown to the user. */
	| { code: string; message: string; status: "refused" };

export interface SitesBilling {
	/** Start billing the add-on for a server. Must be safe to call twice. */
	start: (request: SitesBillingRequest) => Promise<SitesBillingResult>;
	/** Stop billing it (site deleted). Must be safe to call when nothing is billed. */
	stop: (request: Pick<SitesBillingRequest, "serverId">) => Promise<void>;
}

/** The default: nothing is billed and `start` says so. */
export const notConnectedSitesBilling: SitesBilling = {
	start: () => Promise.resolve({ status: "not_connected" }),
	stop: () => Promise.resolve(),
};
