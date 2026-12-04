import { copyFile, lstat, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
	DATABASE_DUMP_DIR,
	type DatabaseEngineId,
} from "@alchemy/shared/databases";

import { isErrno } from "../errors";
import { dropsTo, spawnIdentity } from "../owned";
import type { Owner } from "../owner";
import { DATABASE_ENGINE_DEFINITIONS } from "./docker-driver";

/** Path of a database's dump inside the game data folder. */
export function dumpPath(engine: DatabaseEngineId, name: string): string {
	const extension = DATABASE_ENGINE_DEFINITIONS[engine].dumpExtension;
	return `${DATABASE_DUMP_DIR}/${engine}/${name}.${extension}`;
}

/**
 * Moves dump files between the root only work folder and the game data
 * folder. The data folder belongs to the game, which could plant a
 * symlink there, so the default implementation reads and writes inside it
 * as the game's own user and never as root.
 */
export interface DumpFiles {
	/** Copy a work file into the data folder at `rel`. */
	put: (workFile: string, rel: string) => Promise<void>;
	/** Copy `rel` out of the data folder; false when there is no such file. */
	take: (rel: string, workFile: string) => Promise<boolean>;
	/** When `rel` was written (ms), or null when it is not a regular file. */
	time: (rel: string) => Promise<number | null>;
}

async function spawnOwned(
	args: string[],
	owner: Owner,
	io: { stdin?: string; stdout?: string }
): Promise<number> {
	const proc = Bun.spawn(args, {
		...spawnIdentity(owner),
		stderr: "ignore",
		stdin: io.stdin ? Bun.file(io.stdin) : "ignore",
		stdout: io.stdout ? Bun.file(io.stdout) : "ignore",
	});
	return await proc.exited;
}

/** {@link DumpFiles} on the game data folder, acting as its owner. */
export function ownedDumpFiles(
	dataDir: string,
	owner: () => Owner | null
): DumpFiles {
	return {
		put: async (workFile, rel) => {
			const target = join(dataDir, rel);
			const identity = owner();
			if (!dropsTo(identity)) {
				await mkdir(dirname(target), { recursive: true });
				await copyFile(workFile, target);
				return;
			}
			const made = await spawnOwned(
				["mkdir", "-p", "--", dirname(target)],
				identity,
				{}
			);
			const copied =
				made === 0
					? await spawnOwned(["dd", `of=${target}`, "status=none"], identity, {
							stdin: workFile,
						})
					: made;
			if (copied !== 0) {
				throw new Error("Could not write the dump into the data folder");
			}
		},
		take: async (rel, workFile) => {
			const source = join(dataDir, rel);
			const identity = owner();
			if (!dropsTo(identity)) {
				try {
					await copyFile(source, workFile);
					return true;
				} catch (error) {
					if (isErrno(error, "ENOENT")) {
						return false;
					}
					throw error;
				}
			}
			const code = await spawnOwned(["cat", "--", source], identity, {
				stdout: workFile,
			});
			return code === 0;
		},
		time: async (rel) => {
			try {
				const info = await lstat(join(dataDir, rel));
				return info.isFile() ? Math.round(info.mtimeMs) : null;
			} catch {
				return null;
			}
		},
	};
}
