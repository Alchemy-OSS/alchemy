import type { PolarClient } from "@alchemy/auth/lib/payments";
import type { Context } from "hono";

import { createLogger, errorMessage } from "../lib/logger";
import {
	linkedCustomerPortalUrl,
	linkedCustomerState,
	polarCustomerLinks,
} from "./polar-shared-customer";

const log = createLogger("billing");

const HTTP_SERVER_ERROR = 500;

/** Better Auth's error body, which `authClient.customer.*` reads. */
function failure(c: Context, message: string): Response {
	return c.json({ code: "INTERNAL_SERVER_ERROR", message }, HTTP_SERVER_ERROR);
}

async function wantsRedirect(c: Context): Promise<boolean> {
	if (c.req.method !== "POST") {
		return true;
	}
	const body = (await c.req.json().catch(() => null)) as {
		redirect?: unknown;
	} | null;
	return typeof body?.redirect === "boolean" ? body.redirect : true;
}

/**
 * #53: the Billing card's two Polar calls (`/api/auth/customer/state` and
 * `/customer/portal`) for an account that pays through another product's
 * Polar customer, answered with that customer's Polar id in the same shape
 * as the Polar plugin (which knows only external ids, owned by the other
 * product). Null for unlinked accounts and other paths (the plugin answers).
 */
export async function sharedCustomerAnswer(
	c: Context,
	polar: Pick<PolarClient, "customerSessions" | "customers">,
	accountId: string
): Promise<Response | null> {
	const customerId = await polarCustomerLinks()
		.customerIdOf(accountId)
		.catch(() => null);
	if (!customerId) {
		return null;
	}
	const { path } = c.req;
	if (path.endsWith("/customer/state") && c.req.method === "GET") {
		try {
			return c.json(await linkedCustomerState(polar, customerId));
		} catch (error) {
			log.error("shared polar customer state failed", {
				error: errorMessage(error),
			});
			return failure(c, "Subscriptions list failed");
		}
	}
	if (path.endsWith("/customer/portal")) {
		try {
			const url = await linkedCustomerPortalUrl(polar, customerId);
			return c.json({ redirect: await wantsRedirect(c), url });
		} catch (error) {
			log.error("shared polar customer portal failed", {
				error: errorMessage(error),
			});
			return failure(c, "Customer portal creation failed");
		}
	}
	return null;
}
