import { type Fetcher, HTTPClient, Polar } from "@polar-sh/sdk";
import {
	validateEvent,
	WebhookVerificationError,
} from "@polar-sh/sdk/webhooks";

import { POLAR_API_VERSION, POLAR_VERSION_HEADER } from "./polar-version";

export type PolarServer = "sandbox" | "production";

export interface PolarClientConfig {
	POLAR_ACCESS_TOKEN: string;
	/** Defaults to "sandbox". */
	POLAR_SERVER?: PolarServer;
}

/** Abort one Polar request after this long (#64). */
export const POLAR_TIMEOUT_MS = 15_000;

/**
 * The only place that builds a Polar SDK client. The SDK (0.x) sends no API
 * version of its own, so a request hook adds it. `fetcher` replaces the
 * network in tests.
 *
 * Retries stay off: the SDK (0.47) retries every operation alike, POSTs
 * included (`checkouts.create`, `refunds.create`, `events.ingest` retry
 * 429/500/502/503/504 once a `retryConfig` is set) and sends no
 * idempotency key, so a retried 5xx could charge, refund or bill twice.
 */
export function createPolarClient(
	config: PolarClientConfig,
	fetcher?: Fetcher
): Polar {
	const httpClient = new HTTPClient({ fetcher });
	httpClient.addHook("beforeRequest", (request) => {
		request.headers.set(POLAR_VERSION_HEADER, POLAR_API_VERSION);
	});
	return new Polar({
		accessToken: config.POLAR_ACCESS_TOKEN,
		httpClient,
		retryConfig: { strategy: "none" },
		server: config.POLAR_SERVER ?? "sandbox",
		timeoutMs: POLAR_TIMEOUT_MS,
	});
}

export type PolarClient = ReturnType<typeof createPolarClient>;

/**
 * #89 L2: whether a Polar webhook delivery fails its Standard Webhooks
 * signature. Only a failed signature counts: a payload the SDK cannot parse
 * (a new event type) is left to the plugin's own check.
 */
export function isForgedPolarWebhook(
	body: string,
	headers: Headers,
	secret: string
): boolean {
	try {
		validateEvent(body, Object.fromEntries(headers), secret);
		return false;
	} catch (error) {
		return error instanceof WebhookVerificationError;
	}
}

type Customers = PolarClient["customers"];
type CustomerUpdate = Parameters<Customers["update"]>;

/** Metadata of every Polar customer Alchemy creates (#89 M7). */
export const ALCHEMY_CUSTOMER_METADATA = { createdBy: "alchemy" } as const;

/** Whether Alchemy created this Polar customer (its metadata says so). */
export function isAlchemyCustomer(customer: {
	metadata?: Record<string, unknown> | null;
}): boolean {
	return customer.metadata?.createdBy === ALCHEMY_CUSTOMER_METADATA.createdBy;
}

/**
 * #53: Alchemy shares its Polar organization with other A Major products,
 * and Polar keeps one customer per email there, holding one external
 * (account) id. The Polar plugin's sign-up hook writes the new account's id
 * onto any customer with the same email, before the address is verified.
 * With this, the client never changes the external id of a customer another
 * product made: sign-up creates one when there is none, and once the email
 * is verified the account pays through an existing one by its Polar id
 * (`apps/server/src/billing/polar-customer-link.ts`).
 *
 * The plugin creates the customer before the account exists, without an
 * external id, and writes the id right after (#89 M7). So a customer that
 * Alchemy created (`isAlchemyCustomer`) takes its first external id here.
 */
export function keepOwnedExternalIds<
	T extends { customers: Pick<Customers, "get" | "update"> },
>(client: T): T {
	const { customers } = client;
	const update = customers.update.bind(customers);
	customers.update = async (...args: CustomerUpdate) => {
		const [request] = args;
		const { externalId } = request.customerUpdate;
		if (externalId) {
			const current = await customers.get({ id: request.id });
			const unnamed = !current.externalId && isAlchemyCustomer(current);
			if (!unnamed && current.externalId !== externalId) {
				return current;
			}
		}
		return await update(...args);
	};
	return client;
}

/**
 * Parse the `POLAR_PRODUCTS` env value (JSON object of plan slug -> Polar
 * product id) into checkout product mappings. Invalid JSON or non-string
 * values throw so misconfiguration fails fast at boot.
 */
export function parsePolarProducts(
	value: string | Record<string, string> | undefined | null
): Record<string, string> {
	if (!value) {
		return {};
	}
	const parsed: unknown = typeof value === "string" ? JSON.parse(value) : value;
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error(
			"POLAR_PRODUCTS must be a JSON object of { slug: productId }"
		);
	}
	const out: Record<string, string> = {};
	for (const [slug, productId] of Object.entries(parsed)) {
		if (typeof productId !== "string" || productId.length === 0) {
			throw new Error(`POLAR_PRODUCTS["${slug}"] must be a non-empty string`);
		}
		out[slug] = productId;
	}
	return out;
}
