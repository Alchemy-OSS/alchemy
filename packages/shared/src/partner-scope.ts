import { z } from "zod";

/**
 * What an operator's partner key carries (#105), apart from `./partner` so
 * that `./api-keys` can read it without a circular import.
 */

/** Most return origins on one key. */
export const PARTNER_MAX_RETURN_ORIGINS = 10;
export const EXTERNAL_REF_MAX_CHARS = 128;

const EXTERNAL_REF = /^[\w.:-]+$/;

/** The partner's own id of a server: letters, digits, `_`, `-`, `.` and `:`. */
export const ExternalRefSchema = z
	.string()
	.min(1)
	.max(EXTERNAL_REF_MAX_CHARS)
	.regex(EXTERNAL_REF, "Use letters, digits, '_', '-', '.' or ':'");

/** The parsed address when it is https without a user name or password. */
function httpsUrl(value: string): URL | null {
	try {
		const url = new URL(value);
		const plain = url.username === "" && url.password === "";
		return url.protocol === "https:" && plain ? url : null;
	} catch {
		return null;
	}
}

/** An exact https origin (`https://shop.example`): no path and no wildcard. */
export function isReturnOrigin(value: string): boolean {
	return !value.includes("*") && httpsUrl(value)?.origin === value;
}

/** Whether a checkout may return to `url`: https, on an origin of the key. */
export function partnerReturnAllowed(
	url: string,
	origins: readonly string[]
): boolean {
	const parsed = httpsUrl(url);
	return parsed !== null && origins.includes(parsed.origin);
}

export const PartnerScopeSchema = z.object({
	/** Where the key's checkouts may send the customer back to. */
	returnOrigins: z
		.array(
			z
				.string()
				.max(253)
				.refine(
					isReturnOrigin,
					"Use an exact https origin, such as https://shop.example"
				)
		)
		.min(1)
		.max(PARTNER_MAX_RETURN_ORIGINS),
});
export type PartnerScope = z.infer<typeof PartnerScopeSchema>;
