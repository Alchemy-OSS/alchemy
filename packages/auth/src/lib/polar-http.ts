import type { z } from "zod";

import type { PolarServer } from "./payments";
import {
	POLAR_CREDITS_API_VERSION,
	POLAR_VERSION_HEADER,
} from "./polar-version";

/**
 * Polar endpoints the SDK (0.47) has no method for: the balance of a meter
 * by its external id, manual meter credits, and orders charged on a saved
 * payment method. The same token and server as the SDK client
 * (`createPolarClient`); every other call goes through that client.
 *
 * Like there, nothing is retried here: a caller that retries a POST must
 * make it safe itself (an external id, or the same draft order).
 */

const POLAR_API_URL: Readonly<Record<PolarServer, string>> = {
	production: "https://api.polar.sh",
	sandbox: "https://sandbox-api.polar.sh",
};

/** Abort one request after this long. */
const TIMEOUT_MS = 15_000;

export type PolarHttpFetch = (request: Request) => Promise<Response>;

/** Polar answered with an error, or with a body this code does not know. */
export class PolarHttpError extends Error {
	readonly statusCode: number;

	constructor(statusCode: number, message: string) {
		super(message);
		this.name = "PolarHttpError";
		this.statusCode = statusCode;
	}
}

export interface PolarHttpOptions {
	accessToken: string;
	/** Replaces the network in tests. */
	fetcher?: PolarHttpFetch;
	server: PolarServer;
}

export interface PolarHttpRequest<T> {
	body?: Record<string, unknown>;
	method: "GET" | "POST";
	/** Path with its version prefix, e.g. `/v1/orders/`. */
	path: string;
	query?: Record<string, string>;
	response: z.ZodType<T>;
}

export class PolarHttp {
	private readonly options: PolarHttpOptions;

	constructor(options: PolarHttpOptions) {
		this.options = options;
	}

	async request<T>(input: PolarHttpRequest<T>): Promise<T> {
		const { accessToken, fetcher, server } = this.options;
		const url = new URL(input.path, POLAR_API_URL[server]);
		for (const [name, value] of Object.entries(input.query ?? {})) {
			url.searchParams.set(name, value);
		}
		const request = new Request(url.toString(), {
			body: input.body ? JSON.stringify(input.body) : undefined,
			headers: {
				Accept: "application/json",
				Authorization: `Bearer ${accessToken}`,
				[POLAR_VERSION_HEADER]: POLAR_CREDITS_API_VERSION,
				...(input.body ? { "Content-Type": "application/json" } : {}),
			},
			method: input.method,
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		const response = await (fetcher ?? fetch)(request);
		const what = `${input.method} ${input.path}`;
		if (!response.ok) {
			// The status only: an error body can name the customer.
			await response.body?.cancel();
			throw new PolarHttpError(
				response.status,
				`Polar answered ${response.status} to ${what}`
			);
		}
		const parsed = input.response.safeParse(await response.json());
		if (!parsed.success) {
			throw new PolarHttpError(502, `Polar sent an unknown answer to ${what}`);
		}
		return parsed.data;
	}
}
