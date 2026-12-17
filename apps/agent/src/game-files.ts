import {
	mkdir,
	readdir,
	readFile,
	rename,
	rm,
	writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { GameRuntimeConfigSchema } from "@alchemy/shared/protocol";
import { z } from "zod";

import { createLogger } from "./log";

/**
 * Files the game supervisor keeps on disk: the persisted runtime config and
 * power intent (`state.json`, survives agent restarts) and the v5 e2e pid
 * file (`AGENT_E2E_PID_FILE`).
 */

const log = createLogger("game");

const PersistedStateSchema = z.object({
	config: GameRuntimeConfigSchema.nullable(),
	desiredRunning: z.boolean().nullable(),
});
export type PersistedState = z.infer<typeof PersistedStateSchema>;

const stateFile = (stateDir: string) => join(stateDir, "state.json");

/** Write the state atomically (temp file, then rename); a failure is logged. */
export async function persistState(
	stateDir: string,
	data: PersistedState
): Promise<void> {
	try {
		await mkdir(stateDir, { recursive: true });
		const temp = `${stateFile(stateDir)}.tmp`;
		await writeFile(temp, JSON.stringify(data, null, 2), { mode: 0o600 });
		await rename(temp, stateFile(stateDir));
	} catch (error) {
		log.warn("failed to persist state", error);
	}
}

/** The persisted state, or null on first boot or when the file is invalid. */
export async function loadPersistedState(
	stateDir: string
): Promise<PersistedState | null> {
	let raw: unknown;
	try {
		raw = JSON.parse(await readFile(stateFile(stateDir), "utf8"));
	} catch {
		// First boot.
		return null;
	}
	const parsed = PersistedStateSchema.safeParse(raw);
	if (!parsed.success) {
		log.warn("ignoring invalid persisted state");
		return null;
	}
	return parsed.data;
}

/**
 * Write the game's host pid for the e2e tests (temp file, then rename),
 * unless there is no file, no pid, or the run is over (`current`).
 */
export async function writePidFile(
	file: string | null | undefined,
	pid: () => Promise<number | null | undefined>,
	current: () => boolean
): Promise<void> {
	const value = file ? await pid() : null;
	if (!(file && value && current())) {
		return;
	}
	await mkdir(dirname(file), { recursive: true });
	const temp = `${file}.tmp`;
	await writeFile(temp, String(value));
	await rename(temp, file);
}

export function removePidFile(file: string | null | undefined): void {
	if (file) {
		rm(file, { force: true }).catch((error: unknown) =>
			log.warn("could not remove the e2e pid file", error)
		);
	}
}

/** Reinstall with a wipe: delete everything in the data dir (kept itself). */
export async function wipeDataDir(dataDir: string): Promise<void> {
	await mkdir(dataDir, { recursive: true });
	for (const name of await readdir(dataDir)) {
		await rm(join(dataDir, name), { force: true, recursive: true });
	}
}
