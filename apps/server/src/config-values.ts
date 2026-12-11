import { IPV4_CIDR } from "@alchemy/shared/nodes";

/** The trimmed, non-empty entries of a comma-separated value. */
export function splitList(value: string | undefined | null): string[] {
	return (value ?? "")
		.split(",")
		.map((entry) => entry.trim())
		.filter(Boolean);
}

/** A trimmed env value, or null when it is unset or only whitespace. */
export const blank = (value: string | undefined | null): string | null =>
	value && value.trim() !== "" ? value.trim() : null;

/** "1", "true" or "yes" (any case): an on switch. */
export const truthy = (value: string | undefined | null): boolean =>
	["1", "true", "yes"].includes((value ?? "").trim().toLowerCase());

/** An env value as trimmed text (coerced numbers included); null when unset or blank. */
export const envText = (value: unknown): string | null =>
	value === undefined || value === null ? null : blank(String(value));

/** Throws `<name> <rule>` unless `ok`: a malformed value fails the boot. */
export function checkEnv(ok: boolean, name: string, rule: string): void {
	if (!ok) {
		throw new Error(`${name} ${rule}`);
	}
}

/** A sha256 digest in hex. */
export const SHA256_HEX = /^[0-9a-f]{64}$/;

/**
 * The shortest prefix a node's gateway source may have. A gateway is a
 * few addresses, so a /0 to /7 range (a sixteenth of the internet or more)
 * is a mistake, not a gateway, and there is no switch to allow one.
 */
const MIN_GATEWAY_PREFIX = 8;

/**
 * Every entry of a node provider's gateway sources (`*_INBOUND_SOURCES`)
 * is an IPv4 address or a CIDR of at least /8; otherwise the boot fails.
 * Game servers' player ports are open to everyone through their own rules,
 * not through these.
 */
export function checkGatewaySources(
	sources: readonly string[],
	name: string
): void {
	for (const source of sources) {
		const prefix = Number(source.split("/")[1] ?? "32");
		checkEnv(
			IPV4_CIDR.test(source) && prefix >= MIN_GATEWAY_PREFIX,
			name,
			`has "${source}", not a gateway IPv4 address or CIDR (never wider than /${MIN_GATEWAY_PREFIX})`
		);
	}
}
