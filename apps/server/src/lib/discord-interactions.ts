import { createPublicKey, type KeyObject, verify } from "node:crypto";
import { z } from "zod";

/**
 * What Discord sends to an application's interactions endpoint, as far as
 * the wake commands (#49) need it. Every request is signed with the
 * application's Ed25519 key; Discord also sends wrong signatures on purpose
 * and turns the endpoint off when they are not answered with 401.
 */

/** DER header of a raw 32-byte Ed25519 public key. */
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const PUBLIC_KEY_HEX = /^[0-9a-f]{64}$/i;
const SIGNATURE_HEX = /^[0-9a-f]{128}$/i;
const TIMESTAMP = /^\d{1,12}$/;
/** Older requests are refused, so a recorded one cannot be sent again later. */
export const DISCORD_MAX_AGE_SECONDS = 300;

/** The key of `DISCORD_PUBLIC_KEY`, or null when it is not one. */
export function discordPublicKey(hex: string | null): KeyObject | null {
	if (!(hex && PUBLIC_KEY_HEX.test(hex))) {
		return null;
	}
	return createPublicKey({
		format: "der",
		key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(hex, "hex")]),
		type: "spki",
	});
}

/** Whether Discord signed `body` a moment ago. */
export function isFromDiscord(
	key: KeyObject,
	request: {
		body: string;
		signature: string | undefined;
		timestamp: string | undefined;
	},
	now = Date.now()
): boolean {
	const { body, signature, timestamp } = request;
	if (
		!(
			signature &&
			timestamp &&
			SIGNATURE_HEX.test(signature) &&
			TIMESTAMP.test(timestamp)
		) ||
		Math.abs(now / 1000 - Number(timestamp)) > DISCORD_MAX_AGE_SECONDS
	) {
		return false;
	}
	return verify(
		null,
		Buffer.from(timestamp + body),
		key,
		Buffer.from(signature, "hex")
	);
}

export const INTERACTION_PING = 1;
export const INTERACTION_COMMAND = 2;

export const DiscordInteractionSchema = z.object({
	data: z
		.object({
			name: z.string(),
			options: z
				.array(z.object({ name: z.string(), value: z.unknown() }))
				.optional(),
		})
		.optional(),
	/** Absent in a direct message. */
	guild_id: z.string().optional(),
	member: z
		.object({
			permissions: z.string().regex(/^\d{1,40}$/),
			user: z.object({ id: z.string(), username: z.string() }),
		})
		.optional(),
	type: z.number(),
});
export type DiscordInteraction = z.infer<typeof DiscordInteractionSchema>;

/** Discord's permission bits ADMINISTRATOR (8) and MANAGE_GUILD (32). */
const MANAGES_SERVER = 40n;

/** Whether a member with these permission bits may manage the Discord server. */
export const managesDiscordServer = (permissions: string): boolean =>
	// biome-ignore lint/suspicious/noBitwiseOperators: Discord sends a bit set.
	(BigInt(permissions) & MANAGES_SERVER) !== 0n;

/** The text a member gave for an option of the command. */
export function commandOption(
	interaction: DiscordInteraction,
	name: string
): string | null {
	const value = interaction.data?.options?.find((o) => o.name === name)?.value;
	return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

const CHANNEL_MESSAGE = 4;
const ONLY_FOR_CALLER = 64;

/** An answer in the channel, or one that only the caller sees. */
export const discordReply = (
	content: string,
	audience: "caller" | "channel" = "caller"
) => ({
	data: {
		// A server's name must never ping anybody.
		allowed_mentions: { parse: [] },
		content,
		...(audience === "caller" ? { flags: ONLY_FOR_CALLER } : {}),
	},
	type: CHANNEL_MESSAGE,
});
