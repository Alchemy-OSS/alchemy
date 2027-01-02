import { createHmac, timingSafeEqual } from "node:crypto";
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

const WHSEC_PREFIX = /^whsec_/;
const UNIX_SECONDS = /^\d{1,12}$/;

/** The key inside a Standard Webhooks secret; null when it holds none. */
function standardWebhookKey(secret: string): Buffer | null {
	try {
		const key = Buffer.from(atob(secret.replace(WHSEC_PREFIX, "")), "latin1");
		return key.length > 0 ? key : null;
	} catch {
		return null;
	}
}

/**
 * #314: Polar signs for webhook secrets made since 8 September 2026 with the
 * key inside the secret (Standard Webhooks). Polar's SDK 0.x, and so the
 * Polar plugin, only knows the older way, where the key is the secret's own
 * text. For a delivery signed the new way this returns the same headers with
 * the older signature, which both can check; any other delivery, a forged one
 * included, keeps its headers. The time of the delivery is left to the SDK's
 * check, which reads the same signed header.
 *
 * Not needed any more with `@polar-sh/sdk` 1.9 or newer, which knows both.
 */
export function withReadablePolarSignature(
	body: string,
	headers: Headers,
	secret: string
): Headers {
	const id = headers.get("webhook-id");
	const timestamp = headers.get("webhook-timestamp");
	const signatures = headers.get("webhook-signature");
	const key = standardWebhookKey(secret);
	if (!(id && timestamp && UNIX_SECONDS.test(timestamp) && signatures && key)) {
		return headers;
	}
	const content = `${id}.${timestamp}.${body}`;
	const expected = createHmac("sha256", key).update(content).digest();
	const isSigned = signatures.split(" ").some((entry) => {
		const [version, signature = ""] = entry.split(",", 2);
		const given = Buffer.from(signature, "base64");
		return (
			version === "v1" &&
			given.length === expected.length &&
			timingSafeEqual(given, expected)
		);
	});
	if (!isSigned) {
		return headers;
	}
	const readable = new Headers(headers);
	const older = createHmac("sha256", Buffer.from(secret, "utf-8"))
		.update(content)
		.digest("base64");
	readable.set("webhook-signature", `v1,${older}`);
	return readable;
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
