import { describe, expect, test } from "bun:test";

import {
	createPublicFileDriver,
	parsePublicFilesS3Config,
} from "../src/services/public-files/config";
import { PublicPathError } from "../src/services/public-files/paths";
import {
	createS3PublicFileDriver,
	type PublicFilesS3Config,
} from "../src/services/public-files/s3";
import { RangeNotSatisfiableError } from "../src/services/public-files/types";
import {
	HOSTILE_PATHS,
	LITERAL_PATHS,
	text,
} from "./helpers/public-files-paths";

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
