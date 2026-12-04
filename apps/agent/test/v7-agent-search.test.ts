import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	chmod,
	mkdir,
	realpath,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import {
	FILE_SEARCH_MAX_MATCHES_PER_FILE,
	FsSearchParamsSchema,
} from "@alchemy/shared/file-search";
import { RpcMethods } from "@alchemy/shared/protocol";
import { runFsRead } from "../src/owned";
import type { SearchGrep, SearchWalk } from "../src/owned-ops";
import type { ParsedParams } from "../src/rpc";
import { searchFiles } from "../src/search";
import { SHUTDOWN_ALLOWED_METHODS } from "../src/shutdown";
import { OWNER, rootTestMode, tempDir } from "./helpers";

let dir = "";
let cleanup: () => Promise<void> = async () => undefined;

beforeEach(async () => {
	({ cleanup, dir } = await tempDir());
});
afterEach(async () => {
	await cleanup();
});

/** Parse params like the RPC dispatcher does. */
function params(input: Record<string, unknown>): ParsedParams<"fs.search"> {
	return FsSearchParamsSchema.parse(input);
}

async function tree(): Promise<void> {
	await mkdir(join(dir, "config", "nested"), { recursive: true });
	await mkdir(join(dir, "world", "region"), { recursive: true });
	await mkdir(join(dir, "plugins"), { recursive: true });
	await writeFile(
		join(dir, "server.properties"),
		"motd=Hello\nlevel-name=world\n"
	);
	await writeFile(
		join(dir, "config", "essentials.yml"),
		"a: 1\r\nMOTD: Welcome\r\n"
	);
	await writeFile(
		join(dir, "config", "nested", "deep.yml"),
		"x\ny\nmotd again\n"
	);
	await writeFile(
		join(dir, "world", "region", "r.0.0.yml"),
		"motd in a skipped dir\n"
	);
	await writeFile(join(dir, "plugins", "Plugin.jar"), "motd inside a jar\n");
	await writeFile(
		join(dir, "plugins", "binary.cfg"),
		Buffer.concat([Buffer.from("motd\n"), Buffer.from([0, 1, 2])])
	);
	await writeFile(join(dir, "notes.txt.alchemy-tmp-1"), "motd internal temp\n");
}

describe("fs.search (v7 P7)", () => {
	const scope = () => ({ owner: () => null, root: dir });

	test("glob vs substring name matching (regular files only)", async () => {
		await tree();
		const glob = await searchFiles(scope(), params({ name: "*.yml" }));
		expect(glob.matches.map((match) => match.path)).toEqual([
			"/config/essentials.yml",
			"/config/nested/deep.yml",
		]);
		const substring = await searchFiles(scope(), params({ name: "ESSENTIAL" }));
		expect(substring.matches).toEqual([
			{ path: "/config/essentials.yml", size: 21 },
		]);
		// A directory name never matches; `config` is only a directory here.
		const dirs = await searchFiles(scope(), params({ name: "config" }));
		expect(dirs.matches).toEqual([]);
		expect(glob.truncated).toBe(false);
		expect(glob.scanned).toBeGreaterThan(5);
	});

	test("content search: line numbers, case, previews and skips", async () => {
		await tree();
		const result = await searchFiles(scope(), params({ content: "motd" }));
		expect(result.matches).toEqual([
			{ line: 1, path: "/server.properties", preview: "motd=Hello", size: 28 },
			{
				line: 2,
				path: "/config/essentials.yml",
				preview: "MOTD: Welcome",
				size: 21,
			},
			{
				line: 3,
				path: "/config/nested/deep.yml",
				preview: "motd again",
				size: 15,
			},
		]);
		const sensitive = await searchFiles(
			scope(),
			params({ caseSensitive: true, content: "MOTD" })
		);
		expect(sensitive.matches.map((match) => match.path)).toEqual([
			"/config/essentials.yml",
		]);
		// Skipped dirs are searched on request.
		const all = await searchFiles(
			scope(),
			params({ content: "skipped dir", includeSkipped: true })
		);
		expect(all.matches.map((match) => match.path)).toEqual([
			"/world/region/r.0.0.yml",
		]);
		// Name and content must both match.
		const both = await searchFiles(
			scope(),
			params({ content: "motd", name: "*.properties" })
		);
		expect(both.matches.map((match) => match.path)).toEqual([
			"/server.properties",
		]);
		expect(RpcMethods["fs.search"].result.parse(result)).toEqual(result);
	});

	test("caps matches per file, trims long previews and honours maxFileBytes", async () => {
		const lines = Array.from({ length: 9 }, (_, i) => `needle ${i}`);
		await writeFile(join(dir, "many.txt"), `${lines.join("\n")}\n`);
		const long = `${"x".repeat(5000)}needle${"y".repeat(5000)}`;
		await writeFile(join(dir, "long.txt"), long);
		const result = await searchFiles(scope(), params({ content: "needle" }));
		const many = result.matches.filter((m) => m.path === "/many.txt");
		expect(many).toHaveLength(FILE_SEARCH_MAX_MATCHES_PER_FILE);
		expect(many.map((m) => m.line)).toEqual([1, 2, 3, 4, 5]);
		const longMatch = result.matches.find((m) => m.path === "/long.txt");
		expect(longMatch?.preview).toContain("needle");
		expect(longMatch?.preview?.length).toBeLessThanOrEqual(200);
		expect(longMatch?.preview?.startsWith("…")).toBe(true);
		expect(RpcMethods["fs.search"].result.safeParse(result).success).toBe(true);
		const small = await searchFiles(
			scope(),
			params({ content: "needle", maxFileBytes: 100 })
		);
		expect([...new Set(small.matches.map((m) => m.path))]).toEqual([
			"/many.txt",
		]);
	});

	test("symlinks are neither followed nor content-matched", async () => {
		await writeFile(join(dir, "real.txt"), "root here\n");
		await symlink("/etc", join(dir, "etc-link"));
		await symlink("/etc/passwd", join(dir, "passwd-link"));
		const result = await searchFiles(scope(), params({ content: "root" }));
		expect(result.matches.map((m) => m.path)).toEqual(["/real.txt"]);
		const named = await searchFiles(scope(), params({ name: "passwd" }));
		expect(named.matches).toEqual([]);
	});

	test("grep never reads through an intermediate dir swapped for a symlink", async () => {
		const outside = await tempDir();
		try {
			await writeFile(join(outside.dir, "x"), "needle outside\n");
			await mkdir(join(dir, "cfg"));
			await writeFile(join(dir, "cfg", "x"), "needle inside\n");
			const root = await realpath(dir);
			const grep = (files: string[]) =>
				runFsRead<SearchGrep>(null, {
					caseSensitive: false,
					deadline: Date.now() + 5000,
					files,
					maxFileBytes: 1024,
					maxMatches: 10,
					maxMatchesPerFile: 5,
					needle: "needle",
					op: "searchGrep",
					root,
					sniffBytes: 512,
					windowChars: 200,
				});
			const inside = await grep([join(root, "cfg", "x")]);
			expect(inside.hits).toEqual([
				{ file: 0, line: 1, text: "needle inside" },
			]);
			// The game swaps `cfg/` for a symlink between walk and grep.
			await rm(join(dir, "cfg"), { recursive: true });
			await symlink(outside.dir, join(dir, "cfg"));
			const swapped = await grep([join(root, "cfg", "x")]);
			expect(swapped).toEqual({ hits: [], truncated: false });
			// The walk does not list the swapped-in directory either.
			const walk = await runFsRead<SearchWalk>(null, {
				deadline: Date.now() + 5000,
				dir: join(root, "cfg"),
				hide: [],
				maxEntries: 100,
				op: "searchWalk",
				rel: "cfg",
				skipDirs: [],
			});
			expect(walk.files).toEqual([]);
		} finally {
			await outside.cleanup();
		}
	});

	test("root uses fs.list path rules", async () => {
		await tree();
		const scoped = await searchFiles(
			scope(),
			params({ name: "*.yml", root: "/config/nested" })
		);
		expect(scoped.matches.map((m) => m.path)).toEqual([
			"/config/nested/deep.yml",
		]);
		await expect(
			searchFiles(scope(), params({ name: "x", root: "../etc" }))
		).rejects.toMatchObject({ code: "invalid_path" });
		await expect(
			searchFiles(scope(), params({ name: "x", root: "server.properties" }))
		).rejects.toMatchObject({ code: "invalid_path" });
	});

	test("stops at maxResults, the entry limit and the time budget", async () => {
		await tree();
		const limited = await searchFiles(
			scope(),
			params({ maxResults: 1, name: "*.yml" })
		);
		expect(limited.matches).toHaveLength(1);
		expect(limited.truncated).toBe(true);
		const entries = await searchFiles(scope(), params({ name: "*" }), {
			maxEntries: 2,
			timeBudgetMs: 5000,
		});
		expect(entries).toMatchObject({ scanned: 2, truncated: true });
		const budget = await searchFiles(scope(), params({ content: "motd" }), {
			maxEntries: 20_000,
			timeBudgetMs: 0,
		});
		expect(budget.truncated).toBe(true);
		expect(budget.matches).toEqual([]);
		expect(RpcMethods["fs.search"].result.parse(budget)).toEqual(budget);
	});

	test.if(rootTestMode())(
		"walks as the game's file owner (root only)",
		async () => {
			await chmod(dir, 0o755);
			await mkdir(join(dir, "private"), { mode: 0o700 });
			await writeFile(join(dir, "private", "secret.txt"), "motd secret\n");
			await writeFile(join(dir, "open.txt"), "motd open\n");
			const result = await searchFiles(
				{ owner: () => OWNER, root: dir },
				params({ content: "motd" })
			);
			expect(result.matches.map((m) => m.path)).toEqual(["/open.txt"]);
		}
	);

	test("is allowed while the host shuts down (read-only)", () => {
		expect(SHUTDOWN_ALLOWED_METHODS.has("fs.search")).toBe(true);
	});
});
