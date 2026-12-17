import {
	afterAll,
	afterEach,
	beforeAll,
	describe,
	expect,
	test,
} from "bun:test";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { withHiddenPatterns } from "../src/backup-exclude";
import { AgentError } from "../src/errors";
import {
	hiddenMarkers,
	INTERNAL_MARKERS,
	isHiddenPath,
	resolveSafePath,
	setHiddenNames,
} from "../src/paths";
import { tempDir } from "./helpers";

/**
 * Alchemy-OSS/alchemy#55: on an adopted server the files that hold keys or
 * passwords (`AGENT_HIDDEN_NAMES`, such as titan's `api.cfg`) never reach
 * the file manager, search, archives or backups.
 */

let root = "";
let cleanup: () => Promise<void> = async () => undefined;

beforeAll(async () => {
	const made = await tempDir();
	cleanup = made.cleanup;
	root = join(made.dir, "root");
	await mkdir(join(root, "tf", "cfg"), { recursive: true });
	await writeFile(join(root, "tf", "cfg", "api.cfg"), "key");
	await writeFile(join(root, "tf", "cfg", "server.cfg"), "hostname x");
	await symlink(join(root, "tf", "cfg", "api.cfg"), join(root, "innocent.txt"));
});

afterAll(async () => {
	await cleanup();
});

afterEach(() => {
	setHiddenNames([]);
});

async function expectNotFound(rel: string): Promise<void> {
	try {
		await resolveSafePath(root, rel);
	} catch (error) {
		expect(error).toBeInstanceOf(AgentError);
		expect((error as AgentError).code).toBe("not_found");
		return;
	}
	throw new Error(`expected ${rel} to be hidden`);
}

describe("hidden names", () => {
	test("nothing is hidden unless configured", async () => {
		expect(isHiddenPath("tf/cfg/api.cfg")).toBe(false);
		expect(hiddenMarkers()).toEqual([...INTERNAL_MARKERS]);
		expect((await resolveSafePath(root, "tf/cfg/api.cfg")).rel).toBe(
			"tf/cfg/api.cfg"
		);
	});

	test("a hidden file reads as missing, its neighbours do not", async () => {
		setHiddenNames(["api.cfg"]);
		expect(isHiddenPath("tf/cfg/api.cfg")).toBe(true);
		expect(isHiddenPath("tf/cfg/server.cfg")).toBe(false);
		await expectNotFound("tf/cfg/api.cfg");
		await expectNotFound("./tf//cfg/api.cfg");
		expect((await resolveSafePath(root, "tf/cfg/server.cfg")).rel).toBe(
			"tf/cfg/server.cfg"
		);
	});

	test("a symlink cannot reach a hidden file", async () => {
		setHiddenNames(["api.cfg"]);
		await expectNotFound("innocent.txt");
	});

	test("listings, search and archives leave hidden names out", () => {
		setHiddenNames(["api.cfg", "secrets"]);
		expect(hiddenMarkers()).toEqual([
			...INTERNAL_MARKERS,
			"api.cfg",
			"secrets",
		]);
	});

	test("backups skip hidden files and a restore keeps them", () => {
		const settings = { patterns: ["*.log"], presets: [] };
		expect(withHiddenPatterns(settings)).toBe(settings);
		setHiddenNames(["api.cfg"]);
		expect(withHiddenPatterns(settings).patterns).toEqual([
			"*.log",
			"*api.cfg*",
		]);
		expect(
			withHiddenPatterns({ patterns: ["*api.cfg*"], presets: [] }).patterns
		).toEqual(["*api.cfg*"]);
	});
});
