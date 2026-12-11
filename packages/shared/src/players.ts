import { z } from "zod";

import {
	type CoreGameId,
	GAMES,
	type GameId,
	withTemplateGames,
} from "./games";

/**
 * Players (F3). The agent produces a {@link PlayersSnapshot} for the
 * `players.list` RPC (and pushes `players` events when the list changes):
 *
 * - minecraft-java: `list` via RCON (docker: `docker exec <c> rcon-cli list`,
 *   process runtime: console `list` + capture of the reply line) —
 *   Server List Ping's `players.sample` is capped/hidden by many servers.
 * - minecraft-bedrock: console `list` (reply spans two lines).
 * - tf2 / cs2: A2S_PLAYER (with S2C_CHALLENGE, multi-packet), enriched with
 *   `userId` / `steamId` parsed from console `status` when available. The
 *   same goes for every other game of the `source` family.
 * - `generic` family with an A2S query (Rust, Valheim, Project Zomboid):
 *   A2S_INFO + A2S_PLAYER on the query port, read only. Players with a
 *   blank name are left out, so a game that sends no names (Valheim) has
 *   an empty list and the real count in `online`.
 * - `generic` family without a query (Palworld, Satisfactory, Terraria):
 *   no player list (the unsupported snapshot).
 * - `generic` games have no player action.
 *
 * Every player action is executed through the existing `console.command`
 * RPC with the command(s) built by {@link playerActionCommands}.
 */

/**
 * Whether the game has a player list: every family but `generic`, and the
 * `generic` games that answer an A2S query. The one switch for the Players
 * tab of the web panel and the mobile app, which leave the tab out for a
 * game without one. Player actions are in {@link PLAYER_ACTIONS}.
 */
export function gameHasPlayerList(gameId: GameId): boolean {
	const game = GAMES[gameId];
	return game.family !== "generic" || game.query === "a2s";
}

/** Max players in one {@link PlayersSnapshotSchema} (v3 H10 tunnel bound). */
export const PLAYERS_MAX = 500;
/** Player names longer than this are truncated (display only; actions validate names strictly). */
export const PLAYER_NAME_MAX_CHARS = 64;

/**
 * Control characters (C0, DEL, C1) and Unicode bidi controls (marks,
 * embeddings, overrides, isolates): a player name with them could reorder
 * or hide the text around it in the panel, logs and emails.
 */
const UNSAFE_NAME_CHARS =
	/[\p{Cc}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;

/** A player name without control or bidi characters, cut to {@link PLAYER_NAME_MAX_CHARS}. */
export function cleanPlayerName(value: string): string {
	const clean = value.replace(UNSAFE_NAME_CHARS, "");
	return clean.length > PLAYER_NAME_MAX_CHARS
		? clean.slice(0, PLAYER_NAME_MAX_CHARS)
		: clean;
}

/** Stored and shown cleaned (agent events, RPC results). */
const PlayerNameSchema = z.string().transform(cleanPlayerName);

export const PlayerSchema = z.object({
	/** Seconds connected (A2S only). */
	durationSeconds: z.number().nullable(),
	name: PlayerNameSchema,
	/** Ping in ms when the source reports it (Source `status`). */
	pingMs: z.number().nullable(),
	/** Score (A2S only). */
	score: z.number().nullable(),
	/** Source: SteamID ("[U:1:123]" or "STEAM_1:0:…") from console `status`. */
	steamId: z.string().max(64).nullable(),
	/** Source: numeric userid from console `status` (for kickid/banid). */
	userId: z.number().int().nullable(),
	/** Minecraft Java: UUID when known (from `list uuids`). */
	uuid: z.string().max(64).nullable(),
});
export type Player = z.infer<typeof PlayerSchema>;

export const PlayersSourceSchema = z.enum(["rcon", "console", "a2s", "none"]);
export type PlayersSource = z.infer<typeof PlayersSourceSchema>;

export const PlayersSnapshotSchema = z.object({
	fetchedAt: z.number(),
	max: z.number().int(),
	online: z.number().int(),
	players: z.array(PlayerSchema).max(PLAYERS_MAX),
	source: PlayersSourceSchema,
	/** False when the game is not running or the game has no player query. */
	supported: z.boolean(),
});
export type PlayersSnapshot = z.infer<typeof PlayersSnapshotSchema>;

export const PlayerActionSchema = z.enum([
	"kick",
	"ban",
	"pardon",
	"op",
	"deop",
	"whitelist_add",
	"whitelist_remove",
]);
export type PlayerAction = z.infer<typeof PlayerActionSchema>;

/** Actions offered per core game (order = UI order). Empty for `generic` games. */
const CORE_PLAYER_ACTIONS: Record<CoreGameId, readonly PlayerAction[]> = {
	cs2: ["kick", "ban", "pardon"],
	gmod: ["kick", "ban", "pardon"],
	l4d2: ["kick", "ban", "pardon"],
	"minecraft-bedrock": [
		"kick",
		"op",
		"deop",
		"whitelist_add",
		"whitelist_remove",
	],
	"minecraft-java": [
		"kick",
		"ban",
		"pardon",
		"op",
		"deop",
		"whitelist_add",
		"whitelist_remove",
	],
	palworld: [],
	"project-zomboid": [],
	rust: [],
	satisfactory: [],
	terraria: [],
	tf2: ["kick", "ban", "pardon"],
	valheim: [],
};

/**
 * Actions offered per game. A template game has no player actions yet,
 * whatever its family.
 */
export const PLAYER_ACTIONS: Record<GameId, readonly PlayerAction[]> =
	withTemplateGames(CORE_PLAYER_ACTIONS, () => []);

/** Read-only list files of the core games (paths relative to the data root). */
const CORE_PLAYER_LIST_FILES: Record<
	CoreGameId,
	readonly { key: string; label: string; path: string }[]
> = {
	cs2: [
		{
			key: "banned",
			label: "Banned users",
			path: "game/csgo/cfg/banned_user.cfg",
		},
	],
	gmod: [
		{
			key: "banned",
			label: "Banned users",
			path: "garrysmod/cfg/banned_user.cfg",
		},
	],
	// The cfg folder of Left 4 Dead 2 is outside the data mount.
	l4d2: [],
	"minecraft-bedrock": [
		{ key: "allowlist", label: "Allowlist", path: "allowlist.json" },
		{ key: "permissions", label: "Permissions", path: "permissions.json" },
	],
	"minecraft-java": [
		{ key: "ops", label: "Operators", path: "ops.json" },
		{ key: "whitelist", label: "Whitelist", path: "whitelist.json" },
		{ key: "banned", label: "Banned players", path: "banned-players.json" },
		{ key: "banned-ips", label: "Banned IPs", path: "banned-ips.json" },
	],
	palworld: [],
	"project-zomboid": [],
	rust: [],
	satisfactory: [],
	terraria: [],
	tf2: [
		{ key: "banned", label: "Banned users", path: "tf/cfg/banned_user.cfg" },
	],
	valheim: [],
};

/**
 * Read-only list files shown in the Players tab. A template game shows
 * none yet.
 */
export const PLAYER_LIST_FILES: Record<
	GameId,
	readonly { key: string; label: string; path: string }[]
> = withTemplateGames(CORE_PLAYER_LIST_FILES, () => []);

/** Control characters and double quotes (would break quoting / inject commands). */
const CONTROL_CHARS = /[\p{Cc}"]/gu;

const ReasonSchema = z
	.string()
	.trim()
	.max(200)
	.transform((value) => value.replace(CONTROL_CHARS, " "));

export const PlayerActionInputSchema = z
	.object({
		action: PlayerActionSchema,
		/** Minecraft: player name. Source: used for `kick` when no userId. */
		name: z.string().trim().min(1).max(64).optional(),
		/** Ban/kick message (Minecraft kick/ban, Source kickid). */
		reason: ReasonSchema.optional(),
		/** Source ban/pardon target. */
		steamId: z.string().trim().max(64).optional(),
		/** Source kick/ban target. */
		userId: z.number().int().min(0).optional(),
	})
	.refine(
		(input) => input.name || input.steamId || input.userId !== undefined,
		{
			message: "A player name, userId or steamId is required",
		}
	);
export type PlayerActionInput = z.input<typeof PlayerActionInputSchema>;

/** Minecraft Java names (online mode: 3-16 [A-Za-z0-9_]; offline allows a little more). */
const JAVA_NAME = /^[A-Za-z0-9_.-]{1,32}$/;
/** Bedrock gamertags may contain spaces. */
const BEDROCK_NAME = /^[A-Za-z0-9_ .-]{1,32}$/;
/** SteamID2 (STEAM_X:Y:Z) or SteamID3 ([U:1:Z]). */
const STEAM_ID = /^(STEAM_[0-5]:[01]:\d{1,10}|\[U:1:\d{1,10}\])$/;

export class PlayerActionError extends Error {
	readonly code = "invalid_params";
}

function requireName(name: string | undefined, pattern: RegExp): string {
	if (!(name && pattern.test(name))) {
		throw new PlayerActionError("Invalid player name");
	}
	return name;
}

function withReason(command: string, reason: string | undefined): string {
	return reason ? `${command} ${reason}` : command;
}

function javaCommands(
	action: PlayerAction,
	input: PlayerActionInput
): string[] {
	const name = requireName(input.name, JAVA_NAME);
	switch (action) {
		case "kick":
			return [withReason(`kick ${name}`, input.reason)];
		case "ban":
			return [withReason(`ban ${name}`, input.reason)];
		case "pardon":
			return [`pardon ${name}`];
		case "op":
			return [`op ${name}`];
		case "deop":
			return [`deop ${name}`];
		case "whitelist_add":
			return [`whitelist add ${name}`];
		case "whitelist_remove":
			return [`whitelist remove ${name}`];
		default:
			throw new PlayerActionError(`Unsupported action ${String(action)}`);
	}
}

function bedrockCommands(
	action: PlayerAction,
	input: PlayerActionInput
): string[] {
	const name = `"${requireName(input.name, BEDROCK_NAME)}"`;
	switch (action) {
		case "kick":
			return [withReason(`kick ${name}`, input.reason)];
		case "op":
			return [`op ${name}`];
		case "deop":
			return [`deop ${name}`];
		case "whitelist_add":
			return [`allowlist add ${name}`];
		case "whitelist_remove":
			return [`allowlist remove ${name}`];
		default:
			throw new PlayerActionError(`Bedrock does not support ${action}`);
	}
}

function sourceTarget(input: PlayerActionInput, allowUserId: boolean): string {
	if (input.steamId) {
		if (!STEAM_ID.test(input.steamId)) {
			throw new PlayerActionError("Invalid SteamID");
		}
		return input.steamId;
	}
	if (allowUserId && input.userId !== undefined) {
		return String(input.userId);
	}
	throw new PlayerActionError(
		allowUserId ? "A userId or SteamID is required" : "A SteamID is required"
	);
}

function sourceCommands(
	action: PlayerAction,
	input: PlayerActionInput
): string[] {
	switch (action) {
		case "kick":
			if (input.userId !== undefined || input.steamId) {
				return [
					withReason(`kickid ${sourceTarget(input, true)}`, input.reason),
				];
			}
			return [`kick "${requireName(input.name, BEDROCK_NAME)}"`];
		case "ban":
			// Permanent ban (0 minutes), kick now, persist to banned_user.cfg.
			return [`banid 0 ${sourceTarget(input, true)} kick`, "writeid"];
		case "pardon":
			return [`removeid ${sourceTarget(input, false)}`, "writeid"];
		default:
			throw new PlayerActionError(`Source servers do not support ${action}`);
	}
}

/**
 * Console command(s) for a player action, in execution order. Throws
 * {@link PlayerActionError} for unsupported actions or unsafe targets
 * (names are validated against strict patterns; reasons are stripped of
 * control characters and quotes, so nothing can inject a second command).
 */
export function playerActionCommands(
	gameId: GameId,
	input: PlayerActionInput
): string[] {
	const parsed = PlayerActionInputSchema.parse(input);
	if (!PLAYER_ACTIONS[gameId].includes(parsed.action)) {
		throw new PlayerActionError(
			`${parsed.action} is not available for this game`
		);
	}
	switch (GAMES[gameId].family) {
		case "minecraft-java":
			return javaCommands(parsed.action, parsed);
		case "minecraft-bedrock":
			return bedrockCommands(parsed.action, parsed);
		case "source":
			return sourceCommands(parsed.action, parsed);
		default:
			throw new PlayerActionError(
				"Player actions are not available for this game"
			);
	}
}

export const PlayerActionResponseSchema = z.object({
	/** Commands that were sent, for the activity log / UI toast. */
	commands: z.array(z.string()),
	ok: z.literal(true),
});
export type PlayerActionResponse = z.infer<typeof PlayerActionResponseSchema>;
