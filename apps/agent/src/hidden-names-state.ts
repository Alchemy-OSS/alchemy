import { createHash } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { AgentConfigShape } from "./config";
import { createLogger } from "./log";

const log = createLogger("hidden-names");

/** Remembers since when the current list applies, in the root-only state dir. */
export const HIDDEN_NAMES_STATE_FILE = "hidden-names.json";

const StateSchema = z.object({
	fingerprint: z.string(),
	since: z.number().int().nonnegative(),
});
type State = z.infer<typeof StateSchema>;

/** Say at startup whether an adopted server protects any file names. */
export function logHiddenNames(
	config: Pick<AgentConfigShape, "hiddenNames" | "runtime">
): void {
	if (config.runtime !== "systemd") {
		return;
	}
	// The config refuses a systemd agent without AGENT_HIDDEN_NAMES; an
	// explicit "none" gets here with nothing hidden, so say it loudly.
	if (config.hiddenNames.length === 0) {
		log.error(
			'adopted server with AGENT_HIDDEN_NAMES="none": no file is protected from the file manager, search and archives, and the control plane refuses its backups'
		);
		return;
	}
	log.info("protected file names set", { count: config.hiddenNames.length });
}

/** The same for the same names, in any order. */
function fingerprintOf(names: readonly string[]): string {
	return createHash("sha256")
		.update(JSON.stringify([...new Set(names)].sort()))
		.digest("hex");
}

async function readState(path: string): Promise<State | null> {
	try {
		const parsed = StateSchema.safeParse(
			JSON.parse(await readFile(path, "utf8"))
		);
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}

/**
 * When the current list was first in use (`hello.hiddenNamesSince`), or null
 * when none is set. A changed list, or a lost state file, counts as new. Only
 * this time is reported; the names stay on the server.
 */
export async function hiddenNamesSince(
	stateDir: string,
	names: readonly string[],
	now = Date.now()
): Promise<number | null> {
	const path = join(stateDir, HIDDEN_NAMES_STATE_FILE);
	if (names.length === 0) {
		await rm(path, { force: true }).catch((error) =>
			log.warn("could not remove the protected names state", error)
		);
		return null;
	}
	const fingerprint = fingerprintOf(names);
	const stored = await readState(path);
	if (stored?.fingerprint === fingerprint) {
		return stored.since;
	}
	const state: State = { fingerprint, since: now };
	const temp = `${path}.tmp`;
	try {
		await writeFile(temp, JSON.stringify(state), { mode: 0o600 });
		await rename(temp, path);
	} catch (error) {
		// Still reported; the next start only counts from its own time again.
		log.warn("could not store the protected names state", error);
	}
	return now;
}
