import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { gameFileOwnership } from "../src/owner";

/**
 * #88: an adopted server (systemd runtime) whose record names no file owner
 * keeps the owner its host gave the game folder; the agent never hands the
 * folder or its files to a default user.
 */

const dirs: string[] = [];
afterAll(async () => {
	for (const dir of dirs) {
		await rm(dir, { force: true, recursive: true });
	}
});

async function folder(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "alchemy-owner-"));
	dirs.push(dir);
	return dir;
}

const named = (fileOwner: string) => ({ config: { fileOwner } });

describe("gameFileOwnership", () => {
	test("adopted without an owner: the game folder's own owner", async () => {
		const dataDir = await folder();
		const st = await stat(dataDir);
		const files = await gameFileOwnership(
			{ dataDir, runtime: "systemd" },
			named("")
		);
		expect(files.keepRootOwner).toBe(true);
		expect(files.owner()).toEqual({ gid: st.gid, uid: st.uid });
	});

	test("adopted with an owner: the named owner", async () => {
		const dataDir = await folder();
		const files = await gameFileOwnership(
			{ dataDir, runtime: "systemd" },
			named("1001:1002")
		);
		expect(files.keepRootOwner).toBe(true);
		expect(files.owner()).toEqual({ gid: 1002, uid: 1001 });
	});

	test("before the first config: the game folder's owner", async () => {
		const dataDir = await folder();
		const st = await stat(dataDir);
		const files = await gameFileOwnership(
			{ dataDir, runtime: "systemd" },
			{ config: null }
		);
		expect(files.owner()).toEqual({ gid: st.gid, uid: st.uid });
	});

	test("a game VM: the named owner, or none", async () => {
		const dataDir = await folder();
		const game: { config: { fileOwner: string } } = named("1000:1000");
		const files = await gameFileOwnership({ dataDir, runtime: "docker" }, game);
		expect(files.keepRootOwner).toBe(false);
		expect(files.owner()).toEqual({ gid: 1000, uid: 1000 });
		game.config.fileOwner = "";
		expect(files.owner()).toBeNull();
	});
});
