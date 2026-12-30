import { z } from "zod";

import { GameIdSchema } from "./games";
import { PublicServerStateSchema } from "./public-status";

/**
 * Wake link (#49): a private link that shows whether one server sleeps and
 * wakes it with one button, without an account. For games whose players
 * cannot wake the server by joining (Steam games), and for platforms
 * without a DNS zone, where the public status page is not available.
 *
 *   GET    /api/servers/:id/wake-link  -> WakeLinkDto        [settings]
 *   POST   /api/servers/:id/wake-link  -> WakeLinkDto        [settings] (a new link; the old one stops working)
 *   DELETE /api/servers/:id/wake-link  -> WakeLinkDto        [settings]
 *   GET    /api/public/wake/:token     -> WakeLinkStatusDto  (no auth)
 *   POST   /api/public/wake/:token  PublicWakeInput -> PublicWakeResponse (no auth)
 *   web: /w/[token]
 *
 * The token is the only key, so an unknown one and the link of a deleted
 * server answer the same 404. It stops working when the server changes
 * owner. A visitor can only wake: the limits,
 * Turnstile and billing rules of the public status page apply.
 */

/** 128 random bits as base64url. */
export const WAKE_LINK_TOKEN_PATTERN = /^[A-Za-z0-9_-]{22}$/;
export const WakeLinkTokenSchema = z.string().regex(WAKE_LINK_TOKEN_PATTERN);

/** Web route prefix of the wake page. */
export const WAKE_LINK_WEB_PATH = "/w";

export const WakeLinkDtoSchema = z.object({
	createdAt: z.string().nullable(),
	/** The page to share; null while the server has no link. */
	url: z.string().nullable(),
});
export type WakeLinkDto = z.infer<typeof WakeLinkDtoSchema>;

export const WakeLinkStatusDtoSchema = z.object({
	/** Address players connect with; null while it is not known. */
	connectAddress: z.string().nullable(),
	gameId: GameIdSchema,
	name: z.string(),
	state: PublicServerStateSchema,
	wake: z.object({
		/** The server sleeps and may be woken now. */
		available: z.boolean(),
		requiresTurnstile: z.boolean(),
	}),
});
export type WakeLinkStatusDto = z.infer<typeof WakeLinkStatusDtoSchema>;
