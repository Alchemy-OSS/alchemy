import { z } from "zod";

/**
 * `CatalogResponse.features` (v4): which optional platform services are
 * configured, so clients hide what is unavailable. Absent from older APIs
 * (= every v4 feature off).
 */
export const CatalogFeaturesSchema = z.object({
	/**
	 * v7: the AI assistant is configured (the API key of AI_PROVIDER is set).
	 * Absent from older APIs (= unknown; clients keep the assistant visible
	 * and surface its `ai_unavailable` error).
	 */
	assistant: z.boolean().optional(),
	/** CF_API_KEY is set: CurseForge modpack search. */
	curseforge: z.boolean(),
	/** `<label>.<zone>` suffix shown in the subdomain field; null without a zone. */
	dnsZone: z.string().nullable(),
	// ---- v5 (optional: absent from older APIs) -----------------------------
	/** `LEGAL_VERSION` users must have accepted (B6, `@alchemy/shared/legal`). */
	legalVersion: z.string().optional(),
	/** BACKUP_S3_* complete. */
	offsiteBackups: z.boolean(),
	/**
	 * Plan add-ons (extra memory, extra servers) are sold: released, billing
	 * on and at least one of them has its Polar product or meter. Absent
	 * otherwise: clients show nothing about them.
	 */
	planAddons: z.boolean().optional(),
	/** Public status pages (needs a DNS zone for labels). */
	publicStatus: z.boolean(),
	/** SFTP available on paid plans. */
	sftp: z.boolean(),
	/**
	 * `SIGNUPS_PAUSED` is "1": a sign-up is refused with 403 `signups_paused`
	 * (`@alchemy/shared/signups-paused`), so clients show the waitlist in
	 * place of the sign-up form. Absent otherwise.
	 */
	signupsPaused: z.boolean().optional(),
	/**
	 * `SERVER_STARTS_PAUSED` is "1": every start is refused with 503
	 * `starts_paused` (`@alchemy/shared/starts-paused`), so clients show its
	 * text in place of Start, Create and Wake. Absent from older APIs (= not
	 * paused).
	 */
	startsPaused: z.boolean().optional(),
	/** The Static IP add-on can be bought (B2); false when wakers are off. */
	staticIpAddon: z.boolean().optional(),
	/** Public platform status page (M16), e.g. https://status.example.com. */
	statusPageUrl: z.string().url().nullable().optional(),
	/** H8: SUPPORT_DISCORD_URL. */
	supportDiscordUrl: z.string().url().nullable().optional(),
	/** H8: SUPPORT_EMAIL. */
	supportEmail: z.string().nullable().optional(),
	/** Free trials are offered (`TRIAL_ENABLED` is "1"; off by default). */
	trial: z.boolean(),
	/** NEXT_PUBLIC_TURNSTILE_SITE_KEY-equivalent served by the API (null = no widget). */
	turnstileSiteKey: z.string().nullable(),
	/** GS_DNS_ZONE configured: vanity subdomains + custom domains. */
	vanityDomains: z.boolean(),
	/** A plan sold out in an open region offers the waitlist (B3). */
	waitlist: z.boolean().optional(),
});
