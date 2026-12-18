import { stat } from "node:fs/promises";

export interface Owner {
	gid: number;
	uid: number;
}

const OWNER_PATTERN = /^(\d+):(\d+)$/;

/** Parse "uid:gid". Returns null for anything else. */
export function parseOwner(value: string | null | undefined): Owner | null {
	const match = value ? OWNER_PATTERN.exec(value.trim()) : null;
	if (!(match?.[1] && match[2])) {
		return null;
	}
	return { gid: Number(match[2]), uid: Number(match[1]) };
}

export interface GameFileOwnership {
	/**
	 * Never hand the data root to the owner: an adopted server's game folder
	 * keeps the owner its host gave it (#88).
	 */
	keepRootOwner: boolean;
	/** The game's file owner, late-bound: the runtime config names it. */
	owner: () => Owner | null;
}

/** Where the runtime config is read (the game manager). */
interface ConfigSource {
	readonly config: { fileOwner?: string | null } | null | undefined;
}

/**
 * Who owns the game's files: the owner the control plane names
 * (`fileOwner`). #88: an adopted server (systemd runtime) whose record
 * names none keeps the owner its host gave the game folder, read once at
 * start; the agent never hands its files to some default user. Elsewhere
 * no owner means none.
 */
export async function gameFileOwnership(
	options: { dataDir: string; runtime: string },
	game: ConfigSource
): Promise<GameFileOwnership> {
	const adopted = options.runtime === "systemd";
	let host: Owner | null = null;
	if (adopted) {
		const folder = await stat(options.dataDir);
		host = { gid: folder.gid, uid: folder.uid };
	}
	return {
		keepRootOwner: adopted,
		owner: () => parseOwner(game.config?.fileOwner) ?? host,
	};
}
