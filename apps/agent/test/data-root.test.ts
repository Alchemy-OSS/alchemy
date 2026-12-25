import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	chmod,
	lstat,
	mkdir,
	readFile,
	symlink,
	writeFile,
} from "node:fs/promises";
import { join } from "node:path";

import { openDataParent } from "../src/data-volume";
import { AgentError } from "../src/errors";
import { FileManager } from "../src/fs";
import { prepareDataRoot } from "../src/runtime/mounts";
import { OWNER, rootTestMode, tempDir } from "./helpers";

describe("the server files folder before a start", () => {
	let dir = "";
	let cleanup: () => Promise<void> = async () => undefined;
	beforeEach(async () => {
		({ cleanup, dir } = await tempDir());
	});
	afterEach(() => cleanup());

	test("creates a missing folder", async () => {
		const data = join(dir, "node", "data");
		await prepareDataRoot({ fileOwner: "" }, data);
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
			// A game without a file owner ("") leaves the folder as it is.
			await prepareDataRoot({ fileOwner: "" }, data);
			const again = await lstat(data);
			expect([again.uid, again.gid]).toEqual([1000, 1000]);
		}
	);
});

describe("the folder above the server files (#123)", () => {
	let dir = "";
	let cleanup: () => Promise<void> = async () => undefined;
	beforeEach(async () => {
		({ cleanup, dir } = await tempDir());
	});
	afterEach(() => cleanup());

	// biome-ignore lint/suspicious/noBitwiseOperators: file mode bits
	const modeOf = async (path: string) => (await lstat(path)).mode & 0o777;

	test.if(rootTestMode())(
		"files work below a root-only folder once the agent opened it (root only)",
		async () => {
			// As the first boot scripts left it: everything root:root 700.
			const node = join(dir, "node");
			const data = join(node, "data");
			const backups = join(node, "backups");
			for (const path of [node, data, backups]) {
				await mkdir(path, { mode: 0o700 });
			}
			await chmod(dir, 0o755);
			await writeFile(join(backups, "secret"), "x");
			const files = new FileManager(data, () => OWNER);
			const refused = await files.list("").catch((e: unknown) => e);
			expect((refused as AgentError).message).toContain("Permission denied");

			await openDataParent({ dataDir: data, runtime: "docker" });
			expect(await modeOf(node)).toBe(0o711);
			expect(await modeOf(backups)).toBe(0o700);
			// Also before the game's first start: data still was root-only.
			expect((await files.list("")).entries).toEqual([]);
			await files.writeText("tf/addons/a.cfg", "hi");
			expect(await readFile(join(data, "tf/addons/a.cfg"), "utf8")).toBe("hi");
			expect((await files.list("tf")).entries.map((e) => e.name)).toEqual([
				"addons",
			]);
			expect(await modeOf(data)).toBe(0o700);
		}
	);

	test.if(rootTestMode())(
		"an open folder, an adopted server and a process agent keep their mode (root only)",
		async () => {
			const data = join(dir, "data");
			await mkdir(data);
			await chmod(dir, 0o755);
			await openDataParent({ dataDir: data, runtime: "docker" });
			expect(await modeOf(dir)).toBe(0o755);
			await chmod(dir, 0o700);
			await openDataParent({ dataDir: data, runtime: "systemd" });
			await openDataParent({ dataDir: data, runtime: "process" });
			expect(await modeOf(dir)).toBe(0o700);
		}
	);
});
