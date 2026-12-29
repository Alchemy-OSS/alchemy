import { z } from "zod";

import type { GameId } from "./games";

/**
 * FastDL (issue #81): players of a Source game server download its custom
 * maps, materials, models and sounds over HTTPS instead of from the game
 * server itself. The control plane copies the files to the public file
 * store, packed as `.bz2` the way Source expects, and points the game at
 * them with `sv_downloadurl`.
 *
 * Hidden until it is released (`FASTDL_STATUS` in `./release`).
 */

/** Where a Source game keeps what its players download. */
export interface FastDlGame {
	/** The game's own folder, relative to the data folder (`tf`). */
	folder: string;
	/** Folder inside it whose sub-folders are content packs of their own (`custom`). */
	packs: string;
}

const FASTDL_GAMES: Partial<Record<GameId, FastDlGame>> = {
	css: { folder: "cstrike", packs: "custom" },
	dods: { folder: "dod", packs: "custom" },
	gmod: { folder: "garrysmod", packs: "addons" },
	hl2dm: { folder: "hl2mp", packs: "custom" },
	tf2: { folder: "tf", packs: "custom" },
};

/** The folders of a game that can use FastDL, or null. */
export function fastDlGame(gameId: string): FastDlGame | null {
	return Object.hasOwn(FASTDL_GAMES, gameId)
		? (FASTDL_GAMES[gameId as GameId] ?? null)
		: null;
}

/** The games that can use FastDL. */
export const FASTDL_GAME_IDS = Object.keys(FASTDL_GAMES) as GameId[];

const MIB = 1024 * 1024;

/** Largest file that is published, before it is packed. */
export const FASTDL_MAX_FILE_BYTES = 256 * MIB;
/** Most files of one server. */
export const FASTDL_MAX_FILES = 2000;
/** Most bytes of one server, before they are packed. */
export const FASTDL_MAX_TOTAL_BYTES = 5 * 1024 * MIB;
/** Skipped files that are listed by name; the rest is only counted. */
export const FASTDL_MAX_SKIPPED_LISTED = 50;

/**
 * Why a file in a download folder is not published: `changed` while it was
 * copied, `content` is not what its name says, a `link`, over the `limit`
 * of files or bytes of a server, a `name` that cannot be served, or
 * `too_large`.
 */
export const FASTDL_SKIP_REASONS = [
	"changed",
	"content",
	"limit",
	"link",
	"name",
	"too_large",
] as const;
export type FastDlSkipReason = (typeof FASTDL_SKIP_REASONS)[number];

/** Why FastDL cannot be turned on for a server. */
export const FASTDL_UNAVAILABLE_REASONS = [
	"adopted",
	"storage",
	"trial",
	"unsupported_game",
] as const;
export type FastDlUnavailableReason =
	(typeof FASTDL_UNAVAILABLE_REASONS)[number];

/**
 * `off`; `waiting` for the server to be online before the first copy;
 * `syncing`; `ready`; or `error` when the last copy failed (it is tried
 * again on its own).
 */
export const FASTDL_STATES = [
	"error",
	"off",
	"ready",
	"syncing",
	"waiting",
] as const;
export type FastDlState = (typeof FASTDL_STATES)[number];

export const FastDlDtoSchema = z.object({
	enabled: z.boolean(),
	/** Published files. */
	fileCount: z.number().int().min(0),
	/** What went wrong in the last copy, in plain words. */
	lastError: z.string().nullable(),
	lastSyncAt: z.string().nullable(),
	limits: z.object({
		maxFileBytes: z.number(),
		maxFiles: z.number(),
		maxTotalBytes: z.number(),
	}),
	/** Files that are not published, at most {@link FASTDL_MAX_SKIPPED_LISTED}. */
	skipped: z.array(
		z.object({ path: z.string(), reason: z.enum(FASTDL_SKIP_REASONS) })
	),
	skippedCount: z.number().int().min(0),
	/** Size of the published files on the server. */
	sourceBytes: z.number().min(0),
	state: z.enum(FASTDL_STATES),
	/** Size of the published files as players download them. */
	storedBytes: z.number().min(0),
	/** Null: it can be turned on. */
	unavailable: z.enum(FASTDL_UNAVAILABLE_REASONS).nullable(),
	/** The `sv_downloadurl` of the server; null while it is off. */
	url: z.string().nullable(),
});
export type FastDlDto = z.infer<typeof FastDlDtoSchema>;

export const SetFastDlInputSchema = z.object({ enabled: z.boolean() });
export type SetFastDlInput = z.infer<typeof SetFastDlInputSchema>;
