import { conflict } from "../lib/errors";

/** Shared by the version, world and modpack routes. */

/** Longest a world / version / modpack request may run (backup + stop + RPC). */
export const CHANGE_TIMEOUT_MS = 45 * 60_000;

const DATE_STAMP = /[:T]/g;

/** `2026-12-30-08-15`, for the names of safety backups and exports. */
export const stamp = () =>
	new Date().toISOString().slice(0, 16).replace(DATE_STAMP, "-");

export const agentOffline = () =>
	conflict("Start or wake the server first", "agent_offline");
