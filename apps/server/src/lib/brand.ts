import {
	type Brand,
	brandEnvName,
	brandFromEnv,
	isUpstreamBrand,
	SERVER_BRAND_ENV_PREFIX,
} from "@alchemy/shared/branding";

/**
 * The API's brand (white-label phase 1), from the `BRAND_*` variables.
 * `loadConfig` calls {@link loadServerBrand} at start, so a bad value
 * stops the boot with a plain message; email, notification, assistant
 * and watchdog copy read {@link serverBrand}.
 */

let current: Brand | null = null;

/**
 * The fields the API uses, each declared in `apps/server/.env.schema`.
 * Only these are read: the varlock `ENV` proxy may throw for a key the
 * schema does not declare. The other fields keep their defaults here.
 */
export const SERVER_BRAND_FIELDS = [
	"emailSenderName",
	"name",
	"shortName",
] as const satisfies readonly (keyof Brand)[];

function pickServerBrandEnv(
	env: Readonly<Record<string, unknown>>
): Record<string, unknown> {
	return Object.fromEntries(
		SERVER_BRAND_FIELDS.map((field) => {
			const name = brandEnvName(field, SERVER_BRAND_ENV_PREFIX);
			return [name, env[name]];
		})
	);
}

/** Validate and keep the brand of `env`. Throws `BrandConfigError`. */
export function loadServerBrand(env: Readonly<Record<string, unknown>>): Brand {
	current = brandFromEnv(pickServerBrandEnv(env), SERVER_BRAND_ENV_PREFIX);
	return current;
}

/** The brand loaded at start (read from `process.env` on first use otherwise). */
export function serverBrand(): Brand {
	current ??= brandFromEnv(
		pickServerBrandEnv(process.env),
		SERVER_BRAND_ENV_PREFIX
	);
	return current;
}

/** Test seam: forget the loaded brand, so the next read starts fresh. */
export function resetServerBrand(): void {
	current = null;
}

const DISPLAY_NAME_SPECIALS = /[()<>[\]:;@\\,."]/;
const QUOTED_SPECIALS = /["\\]/g;
const ADDRESS_IN_ANGLES = /<([^<>]+)>\s*$/;
const NOT_TOKEN_CHARS = /[^A-Za-z0-9]/g;

/** A display name as RFC 5322 allows it (quoted when it has specials). */
function formatDisplayName(name: string): string {
	return DISPLAY_NAME_SPECIALS.test(name)
		? `"${name.replace(QUOTED_SPECIALS, "\\$&")}"`
		: name;
}

/**
 * The email sender: EMAIL_FROM as written, unless BRAND_EMAIL_SENDER_NAME
 * is set, which replaces (or adds) the display name in front of the address.
 */
export function brandedSender(
	from: string,
	brand: Pick<Brand, "emailSenderName"> = serverBrand()
): string {
	if (!brand.emailSenderName) {
		return from;
	}
	const address = ADDRESS_IN_ANGLES.exec(from)?.[1]?.trim() ?? from.trim();
	return `${formatDisplayName(brand.emailSenderName)} <${address}>`;
}

/**
 * The User-Agent token Alchemy itself has always sent. The product name
 * became "Alchemy", but webhook receivers may match on this token, so the
 * default brand keeps it.
 */
const UPSTREAM_USER_AGENT_TOKEN = "AlchemyGameCloud";

/** Product token of outgoing User-Agent headers ("AlchemyGameCloud"). */
export function brandUserAgentToken(brand: Pick<Brand, "name">): string {
	if (isUpstreamBrand(brand)) {
		return UPSTREAM_USER_AGENT_TOKEN;
	}
	// A name without ASCII letters or digits still needs a token.
	return brand.name.replace(NOT_TOKEN_CHARS, "") || "Panel";
}
