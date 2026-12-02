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

import {
	createPublicFileDriver,
	parsePublicFilesS3Config,
} from "../src/services/public-files/config";
import { createLocalPublicFileDriver } from "../src/services/public-files/local";
import {
	isPublicPath,
	normalizePublicPath,
	PUBLIC_NAME_MAX_CHARS,
	PublicPathError,
	tenantSegments,
} from "../src/services/public-files/paths";
import {
	createS3PublicFileDriver,
	type PublicFilesS3Config,
} from "../src/services/public-files/s3";
import {
	clampRange,
	type PublicFileStore,
	RangeNotSatisfiableError,
} from "../src/services/public-files/types";

/** Names an attacker would try. Every one must be refused before any storage call. */
const HOSTILE_PATHS: readonly [string, string][] = [
	["parent folder", "../secret.txt"],
	["bare parent folder", ".."],
	["parent folder in the middle", "a/../b.txt"],
	["two parent folders", "a/../../b.txt"],
	["parent folder at the end", "a/.."],
	["absolute POSIX path", "/etc/passwd"],
	["double slash start", "//host/share/x"],
	["Windows drive with back slashes", "C:\\Windows\\win.ini"],
	["Windows drive with slashes", "C:/Windows/win.ini"],
	["back slash", "a\\b.txt"],
	["back slash parent folder", "..\\secret.txt"],
	["UNC path", "\\\\host\\share\\x"],
	["current folder part", "a/./b.txt"],
	["leading current folder", "./a.txt"],
	["bare current folder", "."],
	["empty part", "a//b.txt"],
	["trailing slash", "a/"],
	["empty", ""],
	["dotfile", ".env"],
	["hidden folder", "a/.git/config"],
	["null byte", "a\u0000.png"],
	["null byte before an extension", "evil.html\u0000.png"],
	["line feed", "a\nb.txt"],
	["carriage return", "a\rb.txt"],
	["tab", "a\tb.txt"],
	["escape", "a\u001bb.txt"],
	["delete character", "a\u007fb.txt"],
	["C1 control", "a\u0085b.txt"],
	["right to left override", "a\u202egnp.exe"],
	["zero width space", "a\u200bb.txt"],
	["line separator", "a\u2028b.txt"],
	["byte order mark", "\ufeffa.txt"],
	["name over the limit", `${"x".repeat(PUBLIC_NAME_MAX_CHARS + 1)}.zip`],
	["path over the limit", `${"ab/".repeat(200)}c.txt`],
	["too many folders", `${"a/".repeat(20)}b.txt`],
	["Windows device name", "CON"],
	["Windows device name with an extension", "nul.txt"],
	["Windows device name in a folder", "maps/aux.bsp"],
	["serial port name", "com1.png"],
	["trailing dot", "a.txt."],
	["trailing space", "a.txt "],
	["leading space", " a.txt"],
	["folder with a trailing dot", "a./b.txt"],
	["alternate data stream", "a.txt:hidden"],
	["wildcard", "a*.txt"],
	["question mark", "a?.txt"],
	["angle bracket", "a<b>.txt"],
	["pipe", "a|b.txt"],
	["double quote", 'a"b.txt'],
	["decomposed accent (not NFC)", "e\u0301.txt"],
];

/** Odd but harmless names: they are plain text, so they must simply stay inside the tenant. */
const LITERAL_PATHS = [
	"%2e%2e/secret.txt",
	"%2Fetc%2Fpasswd",
	"a%2f..%2fx",
	"\uff0e\uff0e/x.txt",
	"a..b/c.txt",
	"maps/de_dust2.bsp.bz2",
	"caf\u00e9.png",
];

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

async function text(
	store: PublicFileStore,
	path: string,
	range?: {
		end: number;
		start: number;
	}
): Promise<string | null> {
	const body = await store.get(path, range);
	return body ? await new Response(body.stream).text() : null;
}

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

const RANGE_HEADER = /^bytes=(\d+)-(\d+)$/;

const S3_CONFIG: PublicFilesS3Config = {
	accessKeyId: "AKIDEXAMPLE",
	bucket: "alchemy-public",
	endpoint: "https://s3.example.test",
	forcePathStyle: true,
	prefix: "public-files/",
	region: "auto",
	secretAccessKey: "secret-example",
};

/** An in-memory bucket behind a fake `fetch`: no network. Records every request. */
function fakeBucket() {
	const objects = new Map<string, Uint8Array>();
	const requests: { key: string; method: string; url: URL }[] = [];
	const fetchImpl = (async (
		input: Request | string | URL,
		init?: RequestInit
	) => {
		const request =
			input instanceof Request ? input : new Request(String(input), init);
		const url = new URL(request.url);
		const key = decodeURIComponent(
			url.pathname.slice(`/${S3_CONFIG.bucket}/`.length)
		);
		requests.push({ key, method: request.method, url });
		if (request.method === "PUT") {
			objects.set(key, new Uint8Array(await request.arrayBuffer()));
			return new Response(null, { status: 200 });
		}
		if (request.method === "DELETE") {
			objects.delete(key);
			return new Response(null, { status: 204 });
		}
		if (url.searchParams.get("list-type") === "2") {
			const prefix = url.searchParams.get("prefix") ?? "";
			const contents = [...objects.entries()]
				.filter(([name]) => name.startsWith(prefix))
				.map(
					([name, data]) =>
						`<Contents><Key>${name}</Key><Size>${data.byteLength}</Size><LastModified>2026-11-30T00:00:00.000Z</LastModified></Contents>`
				)
				.join("");
			return new Response(
				`<ListBucketResult><IsTruncated>false</IsTruncated>${contents}</ListBucketResult>`,
				{ status: 200 }
			);
		}
		const bytes = objects.get(key);
		if (!bytes) {
			return new Response("<Error><Code>NoSuchKey</Code></Error>", {
				status: 404,
			});
		}
		const range = RANGE_HEADER.exec(request.headers.get("range") ?? "");
		if (range) {
			const start = Number(range[1]);
			const end = Math.min(Number(range[2]), bytes.byteLength - 1);
			if (start >= bytes.byteLength) {
				return new Response(null, {
					headers: { "content-range": `bytes */${bytes.byteLength}` },
					status: 416,
				});
			}
			const part = bytes.slice(start, end + 1);
			return new Response(part, {
				headers: {
					"content-length": String(part.byteLength),
					"content-range": `bytes ${start}-${end}/${bytes.byteLength}`,
				},
				status: 206,
			});
		}
		return new Response(bytes, {
			headers: { "content-length": String(bytes.byteLength) },
			status: 200,
		});
	}) as typeof fetch;
	return { fetchImpl, objects, requests };
}

describe("s3 driver", () => {
	test("stores under the prefix and tenant, reads, lists and deletes", async () => {
		const bucket = fakeBucket();
		const files = createS3PublicFileDriver(
			S3_CONFIG,
			bucket.fetchImpl
		).forTenant("sites/abc");
		await files.put("maps/arena.bsp", new Blob(["0123456789"]));
		expect([...bucket.objects.keys()]).toEqual([
			"public-files/sites/abc/maps/arena.bsp",
		]);
		expect(await text(files, "maps/arena.bsp")).toBe("0123456789");
		expect(await files.list()).toEqual([
			{
				modifiedAt: new Date("2026-11-30T00:00:00.000Z"),
				path: "maps/arena.bsp",
				sizeBytes: 10,
			},
		]);
		expect(await files.usageBytes()).toBe(10);
		await files.delete("maps/arena.bsp");
		expect(bucket.objects.size).toBe(0);
		expect(await files.get("maps/arena.bsp")).toBeNull();
	});

	test("requests are signed and sent to the bucket host only", async () => {
		const bucket = fakeBucket();
		const files = createS3PublicFileDriver(
			S3_CONFIG,
			bucket.fetchImpl
		).forTenant("sites/abc");
		await files.put("a.txt", new Blob(["a"]));
		await files.get("a.txt");
		for (const request of bucket.requests) {
			expect(request.url.host).toBe("s3.example.test");
			expect(request.url.searchParams.get("X-Amz-Signature")).toBeTruthy();
			expect(request.url.searchParams.get("X-Amz-Credential")).toContain(
				"AKIDEXAMPLE"
			);
		}
	});

	test("serves a byte range and refuses one outside the file", async () => {
		const bucket = fakeBucket();
		const files = createS3PublicFileDriver(
			S3_CONFIG,
			bucket.fetchImpl
		).forTenant("sites/abc");
		await files.put("a.bin", new Blob(["0123456789"]));
		const body = await files.get("a.bin", { end: 5, start: 2 });
		expect(body?.range).toEqual({ end: 5, start: 2 });
		expect(body?.length).toBe(4);
		expect(body?.totalBytes).toBe(10);
		expect(await new Response(body?.stream).text()).toBe("2345");
		await expect(files.get("a.bin", { end: 20, start: 10 })).rejects.toThrow(
			RangeNotSatisfiableError
		);
	});

	test.each(HOSTILE_PATHS)(
		"refuses %s before any request is made",
		async (_name, path) => {
			const bucket = fakeBucket();
			const files = createS3PublicFileDriver(
				S3_CONFIG,
				bucket.fetchImpl
			).forTenant("sites/abc");
			await expect(files.put(path, new Blob(["x"]))).rejects.toThrow(
				PublicPathError
			);
			await expect(files.get(path)).rejects.toThrow(PublicPathError);
			await expect(files.delete(path)).rejects.toThrow(PublicPathError);
			expect(bucket.requests).toEqual([]);
			expect(bucket.objects.size).toBe(0);
		}
	);

	test.each(LITERAL_PATHS)(
		"the odd name %p becomes a key under the tenant prefix",
		async (path) => {
			const bucket = fakeBucket();
			const files = createS3PublicFileDriver(
				S3_CONFIG,
				bucket.fetchImpl
			).forTenant("sites/abc");
			await files.put(path, new Blob(["inside"]));
			expect([...bucket.objects.keys()]).toEqual([
				`public-files/sites/abc/${path}`,
			]);
			expect(await text(files, path)).toBe("inside");
		}
	);

	test("one tenant cannot list or remove another tenant's objects", async () => {
		const bucket = fakeBucket();
		const driver = createS3PublicFileDriver(S3_CONFIG, bucket.fetchImpl);
		const first = driver.forTenant("sites/abc");
		// "abc" is a prefix of "abcd": the trailing slash keeps them apart.
		const second = driver.forTenant("sites/abcd");
		await first.put("a.txt", new Blob(["one"]));
		await second.put("a.txt", new Blob(["two"]));
		expect((await first.list()).map((entry) => entry.path)).toEqual(["a.txt"]);
		expect(await first.deleteAll()).toBe(1);
		expect([...bucket.objects.keys()]).toEqual([
			"public-files/sites/abcd/a.txt",
		]);
	});

	test("a listing with keys outside the prefix or with hostile names is filtered", async () => {
		const bucket = fakeBucket();
		const files = createS3PublicFileDriver(
			S3_CONFIG,
			bucket.fetchImpl
		).forTenant("sites/abc");
		bucket.objects.set("public-files/sites/abc/ok.txt", new Uint8Array(2));
		bucket.objects.set(
			"public-files/sites/abc/../other/x.txt",
			new Uint8Array(2)
		);
		bucket.objects.set("public-files/sites/abc/.hidden", new Uint8Array(2));
		expect((await files.list()).map((entry) => entry.path)).toEqual(["ok.txt"]);
	});

	test("refuses a hostile tenant", () => {
		const driver = createS3PublicFileDriver(S3_CONFIG, fakeBucket().fetchImpl);
		expect(() => driver.forTenant("sites/../backups")).toThrow(PublicPathError);
	});
});

describe("public files settings", () => {
	test("no settings means the local folder", () => {
		expect(parsePublicFilesS3Config({})).toBeNull();
		expect(
			createPublicFileDriver({ localDataRoot: "/tmp/x", s3: null }).name
		).toBe("local");
	});

	test("a full set gives the bucket with its own default prefix", () => {
		const config = parsePublicFilesS3Config({
			PUBLIC_FILES_S3_ACCESS_KEY_ID: "id",
			PUBLIC_FILES_S3_BUCKET: "alchemy-public",
			PUBLIC_FILES_S3_ENDPOINT: "https://fsn1.example.test/",
			PUBLIC_FILES_S3_SECRET_ACCESS_KEY: "secret",
		});
		expect(config).toMatchObject({
			bucket: "alchemy-public",
			endpoint: "https://fsn1.example.test",
			forcePathStyle: false,
			prefix: "public-files/",
		});
		expect(
			createPublicFileDriver({ localDataRoot: "/tmp/x", s3: config }).name
		).toBe("s3");
	});

	test("the backup bucket settings are not read", () => {
		expect(
			parsePublicFilesS3Config({
				BACKUP_S3_ACCESS_KEY_ID: "id",
				BACKUP_S3_BUCKET: "alchemy-backups",
				BACKUP_S3_ENDPOINT: "https://fsn1.example.test",
				BACKUP_S3_SECRET_ACCESS_KEY: "secret",
			})
		).toBeNull();
	});

	test("a partial set fails and names the missing settings", () => {
		expect(() =>
			parsePublicFilesS3Config({
				PUBLIC_FILES_S3_BUCKET: "alchemy-public",
				PUBLIC_FILES_S3_ENDPOINT: "https://fsn1.example.test",
			})
		).toThrow(
			"PUBLIC_FILES_S3_ACCESS_KEY_ID, PUBLIC_FILES_S3_SECRET_ACCESS_KEY"
		);
	});
});
