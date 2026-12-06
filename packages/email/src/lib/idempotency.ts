import { createHash } from "node:crypto";

const KEY_PREFIX = "alchemy-email-v1";

/**
 * The `Idempotency-Key` sent to the provider for one logical email. Callers
 * pass a stable description of the send, such as
 * `verify:<userId>:<sha256 of the token>`; the provider only ever sees its
 * hash, so a raw user id, address or token never leaves the API.
 */
export function providerIdempotencyKey(callerKey: string): string {
	const digest = createHash("sha256").update(callerKey).digest("hex");
	return `${KEY_PREFIX}:${digest}`;
}

/** SHA-256 hex of a secret (a token or a link), for use inside a caller key. */
export function hashForKey(secret: string): string {
	return createHash("sha256").update(secret).digest("hex");
}

/**
 * A caller key from its parts: `emailKey("verify", userId, hashForKey(token))`
 * gives `verify:<userId>:<hash>`. Parts must not contain raw secrets.
 */
export function emailKey(kind: string, ...parts: readonly string[]): string {
	return [kind, ...parts].join(":");
}
