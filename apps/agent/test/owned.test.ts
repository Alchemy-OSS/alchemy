import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	chmod,
	mkdir,
	readdir,
	readFile,
	stat,
	symlink,
} from "node:fs/promises";
import { join } from "node:path";
import { FileManager } from "../src/fs";
import { runFsOps } from "../src/owned";
import { OWNER, rootTestMode, tempDir } from "./helpers";

const isRoot = rootTestMode();

let base = "";
let root = "";
let cleanup: () => Promise<void> = async () => undefined;

beforeEach(async () => {
	const t = await tempDir();
	({ cleanup } = t);
	base = t.dir;
	// The owner must be able to reach the data dir (as on the game VM).
	await chmod(base, 0o755);
	root = join(base, "data");
	await mkdir(root);
});
afterEach(async () => {
	await cleanup();
});

describe("owned file operations", () => {
	test("ops run in order and report errno codes", async () => {
		const results = await runFsOps(null, [
			{ op: "mkdirp", path: join(root, "a/b") },
			{
				data: Buffer.from("hi").toString("base64"),
				mode: 0o600,
				op: "write",
				path: join(root, "a/b/f.txt"),
				temp: join(root, "a/b/f.txt.alchemy-tmp-x"),
			},
		]);
		expect(results).toEqual([null, null]);
		expect(await readFile(join(root, "a/b/f.txt"), "utf8")).toBe("hi");
		expect((await stat(join(root, "a/b/f.txt"))).mode % 0o1000).toBe(0o600);
		const error = await runFsOps(null, [
			{ from: join(root, "missing"), op: "rename", to: join(root, "x") },
		]).catch((e: unknown) => e);
		expect((error as { code?: string }).code).toBe("ENOENT");
	});

	test("a create-only write never replaces a file", async () => {
		const files = new FileManager(root, () => null);
		await files.writeText("new.txt", "first", true);
		const refused = await files
			.writeText("new.txt", "", true)
			.catch((e: unknown) => e);
		expect((refused as { code?: string }).code).toBe("already_exists");
		// The file appears after the check: the write itself refuses it too.
		const raced = await runFsOps(null, [
			{
				createOnly: true,
				data: "",
				mode: null,
				op: "write",
				path: join(root, "new.txt"),
				temp: join(root, "new.txt.tmp"),
			},
		]).catch((e: unknown) => e);
		expect((raced as { code?: string }).code).toBe("EEXIST");
		expect(await readFile(join(root, "new.txt"), "utf8")).toBe("first");
		expect(await readdir(root)).toEqual(["new.txt"]);
	});

	test.skipIf(!isRoot)(
		"as root, writes run as the owner and a swapped symlink cannot escape",
		async () => {
			const files = new FileManager(root, () => OWNER);
			await files.writeText("plugins/x/config.yml", "a: 1\n");
			const written = await stat(join(root, "plugins/x/config.yml"));
			expect(written.uid).toBe(OWNER.uid);
			expect((await stat(root)).uid).toBe(OWNER.uid);

			// A root-only directory outside the data root, reached through a
			// symlink the game process swapped in after the realpath check.
			const secret = join(base, "secret");
			await mkdir(secret, { mode: 0o700 });
			await symlink(secret, join(root, "evil"));
			const error = await runFsOps(OWNER, [
				{
					data: "",
					mode: null,
					op: "write",
					path: join(root, "evil/cron"),
					temp: join(root, "evil/cron.tmp"),
				},
			]).catch((e: unknown) => e);
			expect((error as { code?: string }).code).toBe("EACCES");
		}
	);

	test.skipIf(!isRoot)(
		"an adopted server's data root keeps the owner its host gave it",
		async () => {
			// Writable by the owner without being theirs, as a host may set it.
			await chmod(root, 0o777);
			const before = await stat(root);
			const files = new FileManager(root, () => OWNER, {
				keepRootOwner: true,
			});
			await files.writeText("server.cfg", "hostname x\n");
			expect((await stat(join(root, "server.cfg"))).uid).toBe(OWNER.uid);
			const after = await stat(root);
			expect([after.uid, after.gid]).toEqual([before.uid, before.gid]);
		}
	);
});
