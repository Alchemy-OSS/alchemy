import type { PlayerListsResponse } from "@alchemy/shared/api";
import { getGame } from "@alchemy/shared/games";

export type PlayerListEntry =
	PlayerListsResponse["lists"][number]["entries"][number];

const MAX_ENTRIES = 1000;
const BANID_LINE = /^\s*banid\s+\d+\s+(\S+)/i;
const LINE_BREAK = /\r?\n/;

function text(value: unknown): string | null {
	return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function javaDetail(key: string, row: Record<string, unknown>): string | null {
	if (key === "ops") {
		return typeof row.level === "number" ? `op level ${row.level}` : null;
	}
	const reason = text(row.reason);
	const expires = text(row.expires);
	const parts = [
		reason,
		expires && expires.toLowerCase() !== "forever"
			? `expires ${expires}`
			: null,
	].filter(Boolean);
	return parts.length > 0 ? parts.join(" · ") : null;
}

function jsonRows(content: string): Record<string, unknown>[] {
	const parsed: unknown = JSON.parse(content);
	if (!Array.isArray(parsed)) {
		throw new Error("Expected a JSON array");
	}
	return parsed.filter(
		(row): row is Record<string, unknown> =>
			Boolean(row) && typeof row === "object" && !Array.isArray(row)
	);
}

/**
 * Parse a player list file (F3) into entries. Throws on malformed content
 * (the route logs it and returns an empty list).
 *
 * - Minecraft Java `ops.json` / `whitelist.json` / `banned-*.json`:
 *   `[{ uuid, name, level? , reason?, expires?, ip? }]`
 * - Bedrock `allowlist.json` `[{ name, xuid }]`, `permissions.json`
 *   `[{ permission, xuid }]`
 * - Source `banned_user.cfg`: `banid 0 STEAM_…` lines
 *
 * The format follows the game's family, not its id. A `generic` game has
 * no list files, so nothing of it is parsed.
 */
export function parsePlayerList(
	gameId: string,
	key: string,
	content: string
): PlayerListEntry[] {
	if (content.trim() === "") {
		return [];
	}
	const family = getGame(gameId)?.family;
	if (family === "generic") {
		return [];
	}
	if (family === "source") {
		const entries: PlayerListEntry[] = [];
		for (const line of content.split(LINE_BREAK)) {
			const match = BANID_LINE.exec(line);
			if (match?.[1]) {
				entries.push({ detail: "permanent ban", name: match[1], uuid: null });
			}
		}
		return entries.slice(0, MAX_ENTRIES);
	}
	const rows = jsonRows(content);
	if (family === "minecraft-bedrock") {
		return rows.slice(0, MAX_ENTRIES).map((row) => ({
			detail: key === "permissions" ? text(row.permission) : null,
			name: text(row.name) ?? text(row.xuid) ?? "unknown",
			uuid: text(row.xuid),
		}));
	}
	return rows.slice(0, MAX_ENTRIES).map((row) => ({
		detail: javaDetail(key, row),
		name: text(row.name) ?? text(row.ip) ?? "unknown",
		uuid: text(row.uuid),
	}));
}
