import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { AgentError } from "../src/errors";
import { FileManager } from "../src/fs";
import { tempDir } from "./helpers";

// The file helper runs as a separate Bun process, which needs a POSIX host.
describe.skipIf(process.platform === "win32")("deleting files (#205)", () => {
	let dir = "";
	let cleanup: () => Promise<void> = async () => undefined;
	beforeEach(async () => {
		({ cleanup, dir } = await tempDir());
		await mkdir(join(dir, "logs"));
		await writeFile(join(dir, "logs", "old.log"), "x");
		await writeFile(join(dir, "notes.txt"), "x");
		await writeFile(join(dir, "keep.txt"), "x");
	});
	afterEach(() => cleanup());

	test("one that is already gone does not hold back the others", async () => {
		const files = new FileManager(dir, () => null);
		await files.delete(["gone.txt", "logs", "notes.txt"]);
		expect(await readdir(dir)).toEqual(["keep.txt"]);
	});

	test("none of them there is still an error", async () => {
		const files = new FileManager(dir, () => null);
		const error = await files
			.delete(["gone.txt", "gone-too.txt"])
			.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(AgentError);
		expect((error as AgentError).code).toBe("not_found");
		expect((await readdir(dir)).sort()).toEqual([
			"keep.txt",
			"logs",
			"notes.txt",
		]);
	});
});
