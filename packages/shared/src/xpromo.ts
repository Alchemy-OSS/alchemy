import { z } from "zod";

import {
	isKnownCampaign,
	promoFor,
	type Tentpole,
	type TentpoleCopy,
	XPROMO_SURFACES,
	type XpromoSurface,
	xpromoUrl,
} from "./tentpoles";

/**
 * Renown cross-promo, the Alchemy side. The tentpole calendar is canonical
 * in Renown (`./tentpoles.ts` is a synced copy). With RENOWN_API_URL set,
 * the API fetches Renown's list (`GET <RENOWN_API_URL>/api/renown/tentpoles`,
 * which adds the monthly season starts) and caches it; unset, unreachable
 * or invalid, it uses the bundled `TENTPOLES`. It serves one resolved
 * promo per surface at `GET /api/xpromo`. Clicks are counted per UTC day,
 * surface and campaign (`POST /api/xpromo/clicks`), with nothing stored
 * about the visitor.
 */

export const RENOWN_TENTPOLES_PATH = "/api/renown/tentpoles";
/** How long a fetched (or fallback) tentpole list is reused per instance. */
export const XPROMO_CACHE_MS = 10 * 60_000;
/** Renown is optional: a slow answer falls back to the bundled list. */
export const XPROMO_FETCH_TIMEOUT_MS = 3000;
/** Days the operator click totals cover by default, and at most. */
export const XPROMO_CLICK_DAYS_DEFAULT = 30;
export const XPROMO_CLICK_DAYS_MAX = 365;

/** The surfaces Alchemy renders (it promotes Renown on these). */
export type AlchemyXpromoSurface = Extract<XpromoSurface, `alchemy-${string}`>;

export function isXpromoSurface(value: string): value is XpromoSurface {
	return (XPROMO_SURFACES as readonly string[]).includes(value);
}

/** A known surface that Alchemy renders (`alchemy-*`). */
export function isAlchemyXpromoSurface(
	value: string
): value is AlchemyXpromoSurface {
	return isXpromoSurface(value) && value.startsWith("alchemy-");
}

export const ALCHEMY_XPROMO_SURFACES: readonly AlchemyXpromoSurface[] =
	XPROMO_SURFACES.filter(isAlchemyXpromoSurface);

const MAX_ID_CHARS = 64;
const TENTPOLE_ID = /^[a-z0-9-]{1,64}$/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const RENOWN_HOST = "renown.tf";

/** Only https links to renown.tf (or a subdomain) are shown on Alchemy. */
export function isRenownUrl(value: string): boolean {
	try {
		const url = new URL(value);
		return (
			url.protocol === "https:" &&
			(url.hostname === RENOWN_HOST || url.hostname.endsWith(`.${RENOWN_HOST}`))
		);
	} catch {
		return false;
	}
}

/** An enum, so the OpenAPI document lists the surfaces. */
export const AlchemyXpromoSurfaceSchema = z
	.enum(
		ALCHEMY_XPROMO_SURFACES as [AlchemyXpromoSurface, ...AlchemyXpromoSurface[]]
	)
	.describe("An Alchemy surface that shows the Renown promo");

/** A campaign id a click may report (`isKnownCampaign`). */
export const XpromoCampaignSchema = z
	.string()
	.min(1)
	.max(MAX_ID_CHARS)
	.refine(isKnownCampaign, "Unknown campaign")
	.describe("A tentpole id, a season start (season-<n>-start) or evergreen");

/** `GET /api/xpromo?surface=` */
export const XpromoQuerySchema = z.object({
	surface: AlchemyXpromoSurfaceSchema,
});
export type XpromoQuery = z.infer<typeof XpromoQuerySchema>;

export const XpromoPromoDtoSchema = z.object({
	body: z.string(),
	/** The tentpole id or "evergreen"; also the utm_campaign. */
	campaign: z.string(),
	cta: z.string(),
	headline: z.string(),
	/** True during a tentpole (the louder treatment). */
	loud: z.boolean(),
	surface: AlchemyXpromoSurfaceSchema,
	/** Target with UTM tags (`xpromoUrl`). */
	url: z.string(),
});
export type XpromoPromoDto = z.infer<typeof XpromoPromoDtoSchema>;

export const XpromoResponseSchema = z.object({
	/** Null: nothing to show on this surface now (a banner outside a tentpole). */
	promo: XpromoPromoDtoSchema.nullable(),
	/** Where the calendar came from: Renown's API or the bundled copy. */
	source: z.enum(["renown", "bundled"]),
});
export type XpromoResponse = z.infer<typeof XpromoResponseSchema>;

/** `POST /api/xpromo/clicks` */
export const XpromoClickInputSchema = z.object({
	campaign: XpromoCampaignSchema,
	surface: AlchemyXpromoSurfaceSchema,
});
export type XpromoClickInput = z.infer<typeof XpromoClickInputSchema>;

/** `GET /api/admin/xpromo/clicks` (operators). */
export const XpromoClickTotalsQuerySchema = z.object({
	days: z.coerce
		.number()
		.int()
		.min(1)
		.max(XPROMO_CLICK_DAYS_MAX)
		.default(XPROMO_CLICK_DAYS_DEFAULT),
});

const XpromoClickCountSchema = z.object({
	campaign: z.string(),
	count: z.number().int(),
	surface: z.string(),
});

export const XpromoClickTotalsResponseSchema = z.object({
	/** Per UTC day, newest first. */
	days: z.array(XpromoClickCountSchema.extend({ day: z.string() })),
	/** First UTC day counted (`YYYY-MM-DD`). */
	since: z.string(),
	/** Summed over the window, most clicked first. */
	totals: z.array(XpromoClickCountSchema),
});
export type XpromoClickTotalsResponse = z.infer<
	typeof XpromoClickTotalsResponseSchema
>;

// ---- Renown's tentpole feed -------------------------------------------------

/** Unknown surfaces (added by a newer Renown) are dropped, not fatal. */
const SurfacesSchema = z
	.array(z.string().max(MAX_ID_CHARS))
	.max(32)
	.transform((list) => list.filter(isXpromoSurface));

const RenownCopySchema = z.object({
	body: z.string().max(500),
	cta: z.string().max(60),
	headline: z.string().max(140),
	surfaces: SurfacesSchema,
	url: z.string().max(500),
});

/** Copy shown on Alchemy must link to Renown over https. */
const AlchemyCopySchema = RenownCopySchema.extend({
	url: z.string().max(500).refine(isRenownUrl, "Not a Renown URL"),
});

const DaySchema = z.string().regex(ISO_DAY).nullable();

const TentpoleSchema = z.object({
	alchemy: AlchemyCopySchema.nullable(),
	approximate: z.boolean(),
	end: DaySchema,
	id: z.string().regex(TENTPOLE_ID),
	owner: z.enum(["renown", "alchemy", "tf2"]),
	renown: RenownCopySchema.nullable(),
	start: DaySchema,
});

/** `GET <RENOWN_API_URL>/api/renown/tentpoles` */
export const RenownTentpolesResponseSchema = z.object({
	tentpoles: z.array(TentpoleSchema).max(500),
});

/** Parse Renown's body; null when it is not a valid tentpole list. */
export function parseRenownTentpoles(body: unknown): Tentpole[] | null {
	const parsed = RenownTentpolesResponseSchema.safeParse(body);
	if (!parsed.success) {
		return null;
	}
	return parsed.data.tentpoles.map(
		(entry): Tentpole => ({
			alchemy: entry.alchemy satisfies TentpoleCopy | null,
			approximate: entry.approximate,
			end: entry.end,
			id: entry.id,
			owner: entry.owner,
			renown: entry.renown satisfies TentpoleCopy | null,
			start: entry.start,
		})
	);
}

/** What one Alchemy surface shows now, with the tagged link; null for nothing. */
export function resolveXpromo(
	surface: AlchemyXpromoSurface,
	tentpoles: readonly Tentpole[],
	now: Date = new Date()
): XpromoPromoDto | null {
	const promo = promoFor(surface, tentpoles, now);
	if (!promo) {
		return null;
	}
	return {
		body: promo.copy.body,
		campaign: promo.campaign,
		cta: promo.copy.cta,
		headline: promo.copy.headline,
		loud: promo.loud,
		surface,
		url: xpromoUrl(promo, surface),
	};
}
