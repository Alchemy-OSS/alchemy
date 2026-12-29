/**
 * The registry reader of custom server images (issue #24): a tag becomes
 * the digest of its linux/amd64 image, and nothing a customer or a registry
 * says makes the API ask another host, read without end or wait forever.
 */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";

import { ApiHttpError } from "../src/lib/errors";
import { ImageRegistryReader } from "../src/services/image-registry";

const OCI = "application/vnd.oci.image";
const INDEX = `${OCI}.index.v1+json`;
const MANIFEST = `${OCI}.manifest.v1+json`;
const CONFIG = `${OCI}.config.v1+json`;
const LAYER = `${OCI}.layer.v1.tar+gzip`;
const STORAGE = "https://pkg-containers.githubusercontent.com/blob?sig=1";
const GIB = 1024 ** 3;

const digestOf = (text: string) =>
	`sha256:${createHash("sha256").update(text).digest("hex")}`;

type Json = Record<string, unknown>;
type Answer = (request: { headers: Headers; url: string }) => Response;

interface ImageOptions {
	config?: Json;
	configType?: string;
	layers?: Json[];
	platforms?: Json[] | null;
}

/** One image as a registry serves it, by path below `/v2/owner/game/`. */
function image({
	config = { architecture: "amd64", os: "linux" },
	configType = CONFIG,
	layers = [{ digest: digestOf("l"), mediaType: LAYER, size: 1000 }],
	platforms = [{ architecture: "amd64", os: "linux" }],
}: ImageOptions = {}) {
	const configText = JSON.stringify(config);
	const manifest = JSON.stringify({
		config: {
			digest: digestOf(configText),
			mediaType: configType,
			size: configText.length,
		},
		layers,
		mediaType: MANIFEST,
		schemaVersion: 2,
	});
	const index = JSON.stringify({
		manifests: [
			{
				digest: digestOf("attestation"),
				mediaType: MANIFEST,
				platform: { architecture: "unknown", os: "unknown" },
			},
			...(platforms ?? []).map((platform) => ({
				digest: digestOf(manifest),
				mediaType: MANIFEST,
				platform,
			})),
		],
		mediaType: INDEX,
		schemaVersion: 2,
	});
	const digest = digestOf(manifest);
	const files: Record<string, string> = {
		[`blobs/${digestOf(configText)}`]: configText,
		[`manifests/${digest}`]: manifest,
		"manifests/latest": platforms ? index : manifest,
		"manifests/v1": platforms ? index : manifest,
	};
	return { digest, files };
}

/** A ghcr.io with that image; `answers` replaces single addresses. */
function registry(
	files: Record<string, string>,
	answers: Record<string, Answer> = {}
) {
	const requests: { authorization: string | null; url: string }[] = [];
	const answer = (url: string, headers: Headers): Response => {
		const special = answers[url];
		if (special) {
			return special({ headers, url });
		}
		if (url.startsWith("https://ghcr.io/token?")) {
			return Response.json({ token: "anonymous" });
		}
		const body = files[url.replace("https://ghcr.io/v2/owner/game/", "")];
		return body === undefined
			? new Response("no", { status: 404 })
			: new Response(body);
	};
	const send = ((input: string, init?: RequestInit) => {
		const headers = new Headers(init?.headers);
		requests.push({ authorization: headers.get("authorization"), url: input });
		expect(init?.redirect).toBe("manual");
		return Promise.resolve(answer(input, headers));
	}) as unknown as typeof fetch;
	return { reader: new ImageRegistryReader({ fetch: send }), requests };
}

async function failure(promise: Promise<unknown>): Promise<ApiHttpError> {
	const error = await promise.then(
		() => null,
		(reason: unknown) => reason
	);
	if (!(error instanceof ApiHttpError)) {
		throw new Error(`expected an ApiHttpError, got ${String(error)}`);
	}
	return error;
}

const ADDRESS = "ghcr.io/owner/game:v1";
const V1 = "https://ghcr.io/v2/owner/game/manifests/v1";

describe("image registry reader", () => {
	test("a tag becomes the digest of its linux/amd64 image", async () => {
		const { digest, files } = image({
			config: {
				architecture: "amd64",
				config: { Volumes: { "/data": {} } },
				os: "linux",
			},
		});
		const { reader, requests } = registry(files);
		expect(await reader.resolve(ADDRESS)).toEqual({
			image: `ghcr.io/owner/game@${digest}`,
			reference: ADDRESS,
			sizeBytes: 1000,
			volumes: ["/data"],
		});
		expect(requests[0]).toEqual({
			authorization: null,
			url: "https://ghcr.io/token?service=ghcr.io&scope=repository:owner/game:pull",
		});
		expect(requests.slice(1).every((r) => r.authorization !== null)).toBe(true);
	});

	test("an image without an index and an address with a digest work", async () => {
		const { digest, files } = image({ platforms: null });
		const { reader } = registry(files);
		const pinned = `ghcr.io/owner/game@${digest}`;
		expect((await reader.resolve(ADDRESS)).image).toBe(pinned);
		expect((await reader.resolve(pinned)).image).toBe(pinned);
	});

	test("addresses of other hosts are refused without a request", async () => {
		const { reader, requests } = registry({});
		for (const address of [
			"localhost/owner/game",
			"localhost:5000/game",
			"127.0.0.1/owner/game",
			"[::1]/owner/game",
			"169.254.169.254/latest/meta-data",
			"registry.example.com/owner/game",
			"ghcr.io:8443/owner/game",
			"ghcr.io@evil.example/owner/game",
			"https://ghcr.io/owner/game",
			"ghcr.io/owner/../game",
			"ghcr.io/owner/game?x=1",
		]) {
			expect((await failure(reader.resolve(address))).status).toBe(400);
		}
		expect(requests).toEqual([]);
	});

	test("the config file may come from the registry's storage, without the token", async () => {
		const { digest, files } = image();
		const blob = Object.keys(files).find((path) => path.startsWith("blobs/"));
		const { reader, requests } = registry(files, {
			[`https://ghcr.io/v2/owner/game/${blob}`]: () =>
				new Response(null, { headers: { location: STORAGE }, status: 307 }),
			[STORAGE]: () => new Response(files[blob ?? ""]),
		});
		expect((await reader.resolve(ADDRESS)).image).toEndWith(digest);
		expect(requests.at(-1)).toEqual({ authorization: null, url: STORAGE });
	});

	test("no other redirect is followed", async () => {
		const { files } = image();
		const blob = Object.keys(files).find((path) => path.startsWith("blobs/"));
		const to =
			(location: string): Answer =>
			() =>
				new Response(null, { headers: { location }, status: 302 });
		for (const location of [
			"http://169.254.169.254/latest/meta-data",
			"https://evil.example/blob",
			"http://pkg-containers.githubusercontent.com/blob",
			"https://pkg-containers.githubusercontent.com:8443/blob",
			"https://a@pkg-containers.githubusercontent.com/blob",
			"https://pkg-containers.githubusercontent.com.evil.example/blob",
			"/relative",
		]) {
			const { reader, requests } = registry(files, {
				[`https://ghcr.io/v2/owner/game/${blob}`]: to(location),
			});
			const error = await failure(reader.resolve(ADDRESS));
			expect(error.code).toBe("registry_unavailable");
			expect(requests.map((r) => r.url)).not.toContain(location);
		}
		// Storage may not redirect again, and a manifest may not redirect.
		const twice = registry(files, {
			[`https://ghcr.io/v2/owner/game/${blob}`]: to(STORAGE),
			[STORAGE]: to("https://evil.example/blob"),
		});
		expect((await failure(twice.reader.resolve(ADDRESS))).status).toBe(503);
		const manifest = registry(files, { [V1]: to(STORAGE) });
		expect((await failure(manifest.reader.resolve(ADDRESS))).status).toBe(503);
		expect(manifest.requests).toHaveLength(2);
	});

	test("the token server a registry names is never asked", async () => {
		const { reader, requests } = registry(
			{},
			{
				[V1]: () =>
					new Response(null, {
						headers: {
							"www-authenticate": 'Bearer realm="http://127.0.0.1/token"',
						},
						status: 401,
					}),
			}
		);
		const error = await failure(reader.resolve(ADDRESS));
		expect(error.status).toBe(400);
		expect(error.message).toContain("Only public images");
		expect(requests).toHaveLength(2);
	});

	test("an image for another platform is refused", async () => {
		const arm = { architecture: "arm64", os: "linux" };
		for (const options of [
			{ platforms: [arm] },
			{ platforms: [] },
			{ platforms: [{ architecture: "amd64", os: "linux", variant: "v3" }] },
			{ config: arm },
			{ config: arm, platforms: null },
			{ config: { architecture: "amd64", os: "windows" } },
		]) {
			const { reader } = registry(image(options).files);
			const error = await failure(reader.resolve(ADDRESS));
			expect(error.status).toBe(400);
			expect(error.message).toContain("linux/amd64");
		}
	});

	test("too large, too many layers, foreign layers and other files are refused", async () => {
		const layer = (extra: Json = {}) => ({
			digest: digestOf("l"),
			mediaType: LAYER,
			size: 1,
			...extra,
		});
		const cases: [ImageOptions, string][] = [
			[{ layers: Array.from({ length: 5 }, () => layer({ size: GIB })) }, "GB"],
			[{ layers: Array.from({ length: 128 }, () => layer()) }, "layers"],
			[{ layers: [] }, "layers"],
			[{ layers: [layer({ urls: ["https://evil.example"] })] }, "outside"],
			[
				{
					layers: [
						layer({
							mediaType:
								"application/vnd.docker.image.rootfs.foreign.diff.tar.gzip",
						}),
					],
				},
				"outside",
			],
			[
				{ configType: "application/vnd.cncf.helm.config.v1+json" },
				"not a container image",
			],
			[{ layers: [layer({ size: -1 })] }, "cannot read"],
		];
		for (const [options, reason] of cases) {
			const { reader } = registry(image(options).files);
			const error = await failure(reader.resolve(ADDRESS));
			expect(error.status).toBe(400);
			expect(error.message).toContain(reason);
		}
	});

	test("an answer that is not what its digest says is refused", async () => {
		const { digest, files } = image();
		const other = image({ layers: [{ mediaType: LAYER, size: 7 }] });
		const { reader } = registry({
			...files,
			[`manifests/${digest}`]: other.files[`manifests/${other.digest}`] ?? "",
		});
		expect((await failure(reader.resolve(ADDRESS))).status).toBe(400);
	});

	test("an endless answer is cut off", async () => {
		const chunk = new Uint8Array(1024 * 1024);
		let sent = 0;
		const endless = () =>
			new Response(
				new ReadableStream({
					pull(controller) {
						sent += 1;
						controller.enqueue(chunk);
					},
				})
			);
		const { reader } = registry({}, { [V1]: endless });
		const error = await failure(reader.resolve(ADDRESS));
		expect(error.message).toContain("too large");
		expect(sent).toBeLessThan(10);
	});

	test("a slow registry, a limit and an outage answer 503", async () => {
		const slow = new ImageRegistryReader({
			fetch: ((_url: string, init?: RequestInit) =>
				new Promise((_resolve, reject) => {
					init?.signal?.addEventListener("abort", () =>
						reject(new Error("aborted"))
					);
				})) as unknown as typeof fetch,
			timeoutMs: 5,
		});
		expect((await failure(slow.resolve(ADDRESS))).code).toBe(
			"registry_unavailable"
		);
		for (const status of [429, 500, 503]) {
			const { reader } = registry(
				{},
				{ [V1]: () => new Response(null, { status }) }
			);
			const error = await failure(reader.resolve(ADDRESS));
			expect(error.status).toBe(503);
			expect(error.code).toBe("registry_unavailable");
		}
	});
});
