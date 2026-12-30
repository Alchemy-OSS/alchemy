import {
	TURNSTILE_VERIFY_TIMEOUT_MS,
	TURNSTILE_VERIFY_URL,
	TurnstileVerifyResponseSchema,
} from "@alchemy/shared/turnstile";

import { ApiHttpError } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";

const log = createLogger("turnstile");

export const turnstileFailed = (message = "Verification failed, try again") =>
	new ApiHttpError(400, "turnstile_failed", message);

/**
 * Half a robot check (#169): with only the secret, the waitlist and "Wake
 * now" demand a check that no page can show; with only the site key, the
 * check is shown and never verified. Null when both or neither are set.
 */
export function turnstileProblem(keys: {
	secretKey: string | null;
	siteKey: string | null;
}): string | null {
	if (Boolean(keys.secretKey) === Boolean(keys.siteKey)) {
		return null;
	}
	return keys.secretKey
		? "TURNSTILE_SECRET_KEY is set without TURNSTILE_SITE_KEY: nobody can join the waitlist, wake a server from a public page or start a trial"
		: "TURNSTILE_SITE_KEY is set without TURNSTILE_SECRET_KEY: the check is shown but never verified";
}

/** Say so at boot; the API still starts, because everything else works. */
export function warnTurnstileKeys(
	keys: Parameters<typeof turnstileProblem>[0]
): void {
	const problem = turnstileProblem(keys);
	if (problem) {
		log.warn(problem);
	}
}

/**
 * Cloudflare Turnstile (v4 F10/F12). Without a secret every check passes
 * (the widget is not rendered either: `CatalogFeatures.turnstileSiteKey`).
 */
export class TurnstileVerifier {
	private readonly secret: string | null;
	private readonly fetchImpl: typeof fetch;

	constructor(secret: string | null, fetchImpl: typeof fetch = fetch) {
		this.secret = secret;
		this.fetchImpl = fetchImpl;
	}

	get enabled(): boolean {
		return this.secret !== null;
	}

	/** Throw 400 `turnstile_failed` unless `token` is valid for `action`. */
	async assert(
		token: string | undefined,
		action: string,
		remoteIp: string
	): Promise<void> {
		if (!this.secret) {
			return;
		}
		if (!token) {
			throw turnstileFailed("Complete the verification first");
		}
		let body: unknown;
		try {
			const response = await this.fetchImpl(TURNSTILE_VERIFY_URL, {
				body: JSON.stringify({
					response: token,
					secret: this.secret,
					...(remoteIp ? { remoteip: remoteIp } : {}),
				}),
				headers: { "content-type": "application/json" },
				method: "POST",
				signal: AbortSignal.timeout(TURNSTILE_VERIFY_TIMEOUT_MS),
			});
			body = await response.json();
		} catch (error) {
			log.warn("turnstile verification unavailable", {
				error: errorMessage(error),
			});
			throw turnstileFailed("Verification is unavailable, try again shortly");
		}
		const parsed = TurnstileVerifyResponseSchema.safeParse(body);
		if (!(parsed.success && parsed.data.success)) {
			throw turnstileFailed();
		}
		if (parsed.data.action && parsed.data.action !== action) {
			throw turnstileFailed();
		}
	}
}
