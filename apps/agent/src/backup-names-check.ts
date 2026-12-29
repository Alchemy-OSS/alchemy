import { open } from "node:fs/promises";
import { AgentError } from "./errors";
import { spawnIdentity } from "./owned";
import type { Owner } from "./owner";
import { configuredHiddenNames, isHiddenPath } from "./paths";
import { readLines } from "./util";

/** Below the control plane's timeout of one `backup.upload` batch. */
const LIST_TIMEOUT_MS = 20 * 60 * 1000;
/** Longer than any path in an archive, so a name is never split. */
const MAX_NAME_CHARS = 65_536;

const holdsProtected = () =>
	new AgentError(
		"unsupported",
		"This backup was made before the protected file names of this server were set and holds such files. Create a new backup and delete this one."
	);

/** Archives already read in full: `path` to the version that was checked. */
const checked = new Map<string, string>();

/** Read the entry names of the archive; stops at the first protected one. */
async function archiveHoldsHidden(
	archive: string,
	owner: Owner | null
): Promise<boolean> {
	const input = await open(archive, "r");
	try {
		const tar = Bun.spawn(
			["tar", "--list", "--gzip", "--quoting-style=literal", "--file=-"],
			{
				...spawnIdentity(owner),
				env: { LC_ALL: "C", PATH: process.env.PATH ?? "/usr/bin:/bin" },
				stderr: "ignore",
				stdin: input.fd,
				stdout: "pipe",
			}
		);
		const timer = setTimeout(() => tar.kill("SIGKILL"), LIST_TIMEOUT_MS);
		let found = false;
		try {
			await readLines(
				tar.stdout,
				(line) => {
					if (!found && isHiddenPath(line)) {
						found = true;
						tar.kill("SIGKILL");
					}
				},
				MAX_NAME_CHARS
			);
			const code = await tar.exited;
			if (!found && code !== 0) {
				throw new AgentError(
					"internal",
					"Could not check the file names in this backup"
				);
			}
			return found;
		} finally {
			clearTimeout(timer);
		}
	} finally {
		await input.close();
	}
}

/**
 * Before a backup leaves the server: refuse one that holds a file whose name
 * is protected today (`AGENT_HIDDEN_NAMES`), such as a backup made before
 * the list was set. Without a list nothing is read. A backup is uploaded in
 * several calls, so an archive that passed is not read again.
 */
export async function assertNoHiddenEntries(
	archive: string,
	owner: Owner | null
): Promise<void> {
	const names = configuredHiddenNames();
	if (names.length === 0) {
		return;
	}
	const { mtimeMs, size } = await Bun.file(archive).stat();
	const version = JSON.stringify([size, mtimeMs, names]);
	if (checked.get(archive) === version) {
		return;
	}
	if (await archiveHoldsHidden(archive, owner)) {
		throw holdsProtected();
	}
	checked.set(archive, version);
}
