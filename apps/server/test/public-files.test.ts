import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
	mkdir,
	mkdtemp,
	readdir,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createLocalPublicFileDriver } from "../src/services/public-files/local";
import {
	isPublicPath,
	normalizePublicPath,
	PublicPathError,
	tenantSegments,
} from "../src/services/public-files/paths";
import {
	clampRange,
	RangeNotSatisfiableError,
} from "../src/services/public-files/types";
import {
	HOSTILE_PATHS,
	LITERAL_PATHS,
	text,
} from "./helpers/public-files-paths";

describe("public path rules", () => {
	test.each(HOSTILE_PATHS)("refuses %s", (_name, path) => {
		expect(() => normalizePublicPath(path)).toThrow(PublicPathError);
		expect(isPublicPath(path)).toBe(false);
	});

	test.each(LITERAL_PATHS)("keeps %p unchanged", (path) => {
		expect(normalizePublicPath(path)).toBe(path);
	});

	test("the error text never repeats the input", () => {
		try {
			normalizePublicPath("../<script>alert(1)</script>");
			throw new Error("expected a refusal");
		} catch (error) {
			expect(error).toBeInstanceOf(PublicPathError);
			expect((error as Error).message).not.toContain("script");
		}
	});

	test.each([
		"",
		"../other",
		"sites/../fastdl",
		"sites//abc",
		"/sites/abc",
		"sites/abc/",
		"Sites/ABC",
		"sites/ab.cd",
		"sites/a b",
		"sites/a\\b",
		"a/b/c/d",
		"sites/-abc",
	])("refuses the tenant %p", (tenant) => {
		expect(() => tenantSegments(tenant)).toThrow(PublicPathError);
	});

	test("accepts a tenant made of a kind and an id", () => {
		expect(tenantSegments("sites/64f000000000000000000011")).toEqual([
			"sites",
			"64f000000000000000000011",
		]);
	});
});

describe("byte ranges", () => {
	test("a range inside the file is kept and an over long end is cut", () => {
		expect(clampRange({ end: 4, start: 2 }, 10)).toEqual({ end: 4, start: 2 });
		expect(clampRange({ end: 99, start: 5 }, 10)).toEqual({ end: 9, start: 5 });
		expect(clampRange(undefined, 10)).toBeNull();
	});

	test.each([
		[{ end: 12, start: 10 }, 10],
		[{ end: 1, start: 2 }, 10],
		[{ end: 2, start: -1 }, 10],
		[{ end: 0, start: 0 }, 0],
		[{ end: 2.5, start: 1 }, 10],
	])("refuses %p for a file of %p bytes", (range, total) => {
		expect(() => clampRange(range, total)).toThrow(RangeNotSatisfiableError);
	});
});

describe("local driver", () => {
	let root = "";
	let outside = "";

	beforeAll(async () => {
		const base = await mkdtemp(join(tmpdir(), "alchemy-public-files-"));
		root = join(base, "store");
		outside = join(base, "outside");
		await mkdir(outside, { recursive: true });
		await writeFile(join(outside, "secret.txt"), "top secret");
	});

	afterAll(async () => {
		await rm(join(root, ".."), { force: true, recursive: true });
	});

	const store = (tenant = "sites/aaa") =>
		createLocalPublicFileDriver(root).forTenant(tenant);

	test("stores, reads, lists, measures and deletes a file", async () => {
		const files = store("sites/roundtrip");
		await files.put("maps/arena.bsp", new Blob(["0123456789"]));
		expect(await text(files, "maps/arena.bsp")).toBe("0123456789");
		expect(await files.list()).toEqual([
			{
				modifiedAt: expect.any(Date),
				path: "maps/arena.bsp",
				sizeBytes: 10,
			},
		]);
		expect(await files.usageBytes()).toBe(10);
		await files.delete("maps/arena.bsp");
		expect(await files.get("maps/arena.bsp")).toBeNull();
		expect(await files.usageBytes()).toBe(0);
	});

	test("serves a byte range and refuses one outside the file", async () => {
		const files = store("sites/ranges");
		await files.put("a.bin", new Blob(["0123456789"]));
		const body = await files.get("a.bin", { end: 5, start: 2 });
		expect(body?.range).toEqual({ end: 5, start: 2 });
		expect(body?.length).toBe(4);
		expect(body?.totalBytes).toBe(10);
		expect(await new Response(body?.stream).text()).toBe("2345");
		expect(await text(files, "a.bin", { end: 500, start: 8 })).toBe("89");
		await expect(files.get("a.bin", { end: 20, start: 10 })).rejects.toThrow(
			RangeNotSatisfiableError
		);
	});

	test("a missing file is null and deleting it is fine", async () => {
		const files = store("sites/missing");
		expect(await files.get("nothing.txt")).toBeNull();
		await files.delete("nothing.txt");
		expect(await files.list()).toEqual([]);
	});

	test.each(HOSTILE_PATHS)(
		"refuses to write, read or delete %s",
		async (_name, path) => {
			const files = store("sites/hostile");
			await expect(files.put(path, new Blob(["x"]))).rejects.toThrow(
				PublicPathError
			);
			await expect(files.get(path)).rejects.toThrow(PublicPathError);
			await expect(files.delete(path)).rejects.toThrow(PublicPathError);
		}
	);

	test("hostile writes left nothing outside the tenant folder", async () => {
		const files = store("sites/hostile");
		expect(await files.list()).toEqual([]);
		expect(await readdir(outside)).toEqual(["secret.txt"]);
		// Only tenant folders exist under the root, nothing beside it.
		expect(await readdir(join(root, ".."))).toEqual(
			expect.arrayContaining(["outside", "store"])
		);
		expect((await readdir(join(root, ".."))).length).toBe(2);
	});

	test.each(LITERAL_PATHS)(
		"the odd name %p stays inside the tenant folder",
		async (path) => {
			const files = store("sites/literal");
			await files.put(path, new Blob(["inside"]));
			expect(await text(files, path)).toBe("inside");
			expect((await files.list()).map((entry) => entry.path)).toContain(path);
			expect(await readdir(outside)).toEqual(["secret.txt"]);
		}
	);

	test("one tenant cannot see or remove another tenant's files", async () => {
		const first = store("sites/tenant-one");
		const second = store("sites/tenant-two");
		await first.put("a.txt", new Blob(["one"]));
		await second.put("a.txt", new Blob(["two"]));
		expect(await text(first, "a.txt")).toBe("one");
		expect(await second.deleteAll()).toBe(1);
		expect(await text(first, "a.txt")).toBe("one");
		expect(await second.list()).toEqual([]);
	});

	test("a link inside the tenant folder that leads outside is never followed", async () => {
		const files = store("sites/linked");
		await files.put("real.txt", new Blob(["real"]));
		const tenantFolder = join(root, "sites", "linked");
		// A junction on Windows (needs no extra rights), a folder link elsewhere.
		await symlink(
			outside,
			join(tenantFolder, "escape"),
			process.platform === "win32" ? "junction" : "dir"
		);
		await expect(files.get("escape/secret.txt")).rejects.toThrow(
			PublicPathError
		);
		await expect(
			files.put("escape/planted.txt", new Blob(["planted"]))
		).rejects.toThrow(PublicPathError);
		await expect(files.delete("escape/secret.txt")).rejects.toThrow(
			PublicPathError
		);
		expect(await readdir(outside)).toEqual(["secret.txt"]);
		// Listing does not walk into the link either.
		expect((await files.list()).map((entry) => entry.path)).toEqual([
			"real.txt",
		]);
	});

	test("refuses a hostile tenant", () => {
		expect(() => store("sites/../../outside")).toThrow(PublicPathError);
	});
});
