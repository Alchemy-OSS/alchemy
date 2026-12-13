import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { lstat, mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { AgentError } from "../src/errors";
import { prepareDataRoot } from "../src/runtime/mounts";
import { rootTestMode, tempDir } from "./helpers";

describe("the server files folder before a start", () => {
	let dir = "";
	let cleanup: () => Promise<void> = async () => undefined;
	beforeEach(async () => {
		({ cleanup, dir } = await tempDir());
	});
	afterEach(() => cleanup());

	test("creates a missing folder", async () => {
		const data = join(dir, "node", "data");
		await prepareDataRoot({ fileOwner: undefined }, data);
		expect((await lstat(data)).isDirectory()).toBe(true);
	});

	test("refuses a link in its place", async () => {
		const target = join(dir, "elsewhere");
		await mkdir(target);
		const data = join(dir, "data");
		await symlink(target, data);
		const error = await prepareDataRoot({ fileOwner: "1000:1000" }, data).catch(
			(e: unknown) => e
		);
		expect(error).toBeInstanceOf(AgentError);
		expect((error as AgentError).code).toBe("invalid_path");
	});

	test.if(rootTestMode())(
		"a root-owned folder goes to the game's file owner, its contents keep theirs (root only)",
		async () => {
			// As the Azure boot script leaves it: root:root 700.
			const data = join(dir, "data");
			await mkdir(data, { mode: 0o700 });
			await writeFile(join(data, "server.cfg"), "x");
			await prepareDataRoot({ fileOwner: "1000:1000" }, data);
			const root = await lstat(data);
			expect([root.uid, root.gid]).toEqual([1000, 1000]);
			const file = await lstat(join(data, "server.cfg"));
			expect([file.uid, file.gid]).toEqual([0, 0]);
			// A game without a file owner leaves the folder as it is.
			await prepareDataRoot({ fileOwner: undefined }, data);
			const again = await lstat(data);
			expect([again.uid, again.gid]).toEqual([1000, 1000]);
		}
	);
});
