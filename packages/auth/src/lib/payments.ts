import { type Fetcher, HTTPClient, Polar } from "@polar-sh/sdk";

import { POLAR_API_VERSION, POLAR_VERSION_HEADER } from "./polar-version";

export type PolarServer = "sandbox" | "production";

export interface PolarClientConfig {
	POLAR_ACCESS_TOKEN: string;
	/** Defaults to "sandbox". */
	POLAR_SERVER?: PolarServer;
}

/**
 * The only place that builds a Polar SDK client. The SDK (0.x) sends no API
 * version of its own, so a request hook adds it. `fetcher` replaces the
 * network in tests.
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
		server: config.POLAR_SERVER ?? "sandbox",
	});
}

export type PolarClient = ReturnType<typeof createPolarClient>;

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
