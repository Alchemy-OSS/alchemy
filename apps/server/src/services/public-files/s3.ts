import type { BackupS3Config } from "@alchemy/shared/backups-offsite";

import { S3Client, S3Error } from "../s3";
import { isPublicPath, publicPathSegments, tenantSegments } from "./paths";
import {
	type ByteRange,
	clampRange,
	type PublicFileBody,
	type PublicFileDriver,
	type PublicFileEntry,
	type PublicFileStore,
	RangeNotSatisfiableError,
} from "./types";

/** Same shape as the offsite backup bucket config (`PUBLIC_FILES_S3_*`). */
export type PublicFilesS3Config = BackupS3Config;

/** Lifetime of the signed URLs the driver makes for its own requests. */
const SIGNED_URL_SECONDS = 300;
const REQUEST_TIMEOUT_MS = 60_000;
/** An upload gets a second per MiB on top. */
const UPLOAD_BYTES_PER_MS = 1024;
/** Pages of 1000 keys read per listing before giving up. */
const MAX_LIST_PAGES = 50;

const CONTENTS = /<Contents>([\s\S]*?)<\/Contents>/g;
const KEY = /<Key>([^<]+)<\/Key>/;
const SIZE = /<Size>(\d+)<\/Size>/;
const LAST_MODIFIED = /<LastModified>([^<]+)<\/LastModified>/;
const TRUNCATED = /<IsTruncated>true<\/IsTruncated>/;
const NEXT_TOKEN = /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/;
const CONTENT_RANGE = /^bytes (\d+)-(\d+)\/(\d+)$/;
const RANGE_TOTAL = /\/(\d+)$/;

const XML_ENTITIES: Record<string, string> = {
	"&amp;": "&",
	"&apos;": "'",
	"&gt;": ">",
	"&lt;": "<",
	"&quot;": '"',
};
const XML_ENTITY = /&(?:amp|apos|gt|lt|quot);/g;

const decodeXml = (text: string): string =>
	text.replace(XML_ENTITY, (entity) => XML_ENTITIES[entity] ?? entity);

/**
 * Entries of one ListObjectsV2 page. The listing is never trusted: only
 * keys under `keyPrefix` whose rest is a path the store itself would
 * accept are kept.
 */
function listedEntries(xml: string, keyPrefix: string): PublicFileEntry[] {
	const out: PublicFileEntry[] = [];
	for (const match of xml.matchAll(CONTENTS)) {
		const entry = match[1] ?? "";
		const key = decodeXml(KEY.exec(entry)?.[1] ?? "");
		const path = key.startsWith(keyPrefix) ? key.slice(keyPrefix.length) : "";
		if (!isPublicPath(path)) {
			continue;
		}
		const modified = LAST_MODIFIED.exec(entry)?.[1];
		out.push({
			modifiedAt: modified ? new Date(modified) : null,
			path,
			sizeBytes: Number(SIZE.exec(entry)?.[1] ?? "0"),
		});
	}
	return out;
}

/**
 * S3 driver: one private bucket, each tenant under
 * `<prefix><tenant>/`. Requests are signed (SigV4) by the existing
 * `S3Client`; this driver only builds keys and reads answers. The bucket
 * is never public and no signed URL ever leaves the server.
 */
class S3PublicFileStore implements PublicFileStore {
	private readonly client: S3Client;
	private readonly fetchImpl: typeof fetch;
	/** `<prefix><tenant>/`: every key of this store starts with it. */
	private readonly keyPrefix: string;

	constructor(client: S3Client, fetchImpl: typeof fetch, tenant: string) {
		this.client = client;
		this.fetchImpl = fetchImpl;
		this.keyPrefix = `${client.config.prefix}${tenantSegments(tenant).join("/")}/`;
	}

	private key(path: string): string {
		return `${this.keyPrefix}${publicPathSegments(path).join("/")}`;
	}

	async put(path: string, body: Blob): Promise<void> {
		const url = await this.client.presign(
			"PUT",
			this.key(path),
			SIGNED_URL_SECONDS
		);
		const response = await this.fetchImpl(url, {
			body,
			headers: {
				"content-length": String(body.size),
				"content-type": "application/octet-stream",
			},
			method: "PUT",
			signal: AbortSignal.timeout(
				REQUEST_TIMEOUT_MS + Math.ceil(body.size / UPLOAD_BYTES_PER_MS)
			),
		});
		if (!response.ok) {
			await response.body?.cancel();
			throw new S3Error(response.status, "PutFailed", "S3 PUT failed");
		}
		await response.body?.cancel();
	}

	/** GET with a time limit on the answer, not on the body: a player's download may be slow. */
	private async open(
		url: string,
		headers: Record<string, string>
	): Promise<Response> {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
		try {
			return await this.fetchImpl(url, {
				headers,
				method: "GET",
				signal: controller.signal,
			});
		} finally {
			clearTimeout(timer);
		}
	}

	async get(path: string, range?: ByteRange): Promise<PublicFileBody | null> {
		const url = await this.client.presign(
			"GET",
			this.key(path),
			SIGNED_URL_SECONDS
		);
		const response = await this.open(
			url,
			range ? { range: `bytes=${range.start}-${range.end}` } : {}
		);
		if (response.status === 404) {
			await response.body?.cancel();
			return null;
		}
		if (response.status === 416) {
			await response.body?.cancel();
			const total = RANGE_TOTAL.exec(
				response.headers.get("content-range") ?? ""
			)?.[1];
			throw new RangeNotSatisfiableError(Number(total ?? 0));
		}
		if (!(response.ok && response.body)) {
			await response.body?.cancel();
			throw new S3Error(response.status, "GetFailed", "S3 GET failed");
		}
		const length = Number(response.headers.get("content-length") ?? "0");
		const match = CONTENT_RANGE.exec(
			response.headers.get("content-range") ?? ""
		);
		if (response.status === 206 && match) {
			const totalBytes = Number(match[3]);
			const served = clampRange(
				{ end: Number(match[2]), start: Number(match[1]) },
				totalBytes
			);
			return {
				length: served ? served.end - served.start + 1 : length,
				range: served,
				stream: response.body,
				totalBytes,
			};
		}
		return {
			length,
			range: null,
			stream: response.body,
			totalBytes: length,
		};
	}

	async delete(path: string): Promise<void> {
		await this.client.deleteObject(this.key(path));
	}

	async deleteAll(): Promise<number> {
		const entries = await this.list();
		for (const entry of entries) {
			await this.client.deleteObject(`${this.keyPrefix}${entry.path}`);
		}
		return entries.length;
	}

	async list(): Promise<PublicFileEntry[]> {
		const out: PublicFileEntry[] = [];
		let token = "";
		for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
			// An empty key signs a request on the bucket itself (ListObjectsV2).
			const url = await this.client.presign("GET", "", SIGNED_URL_SECONDS, {
				"list-type": "2",
				prefix: this.keyPrefix,
				...(token ? { "continuation-token": token } : {}),
			});
			const response = await this.fetchImpl(url, {
				method: "GET",
				signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
			});
			const text = await response.text();
			if (!response.ok) {
				throw new S3Error(response.status, "ListFailed", "S3 list failed");
			}
			out.push(...listedEntries(text, this.keyPrefix));
			token = TRUNCATED.test(text)
				? decodeXml(NEXT_TOKEN.exec(text)?.[1] ?? "")
				: "";
			if (!token) {
				break;
			}
		}
		return out.sort((a, b) => a.path.localeCompare(b.path));
	}

	async usageBytes(): Promise<number> {
		const entries = await this.list();
		return entries.reduce((sum, entry) => sum + entry.sizeBytes, 0);
	}
}

/** The S3 driver for `config`. `fetchImpl` is replaced in tests (no network). */
export function createS3PublicFileDriver(
	config: PublicFilesS3Config,
	fetchImpl: typeof fetch = fetch
): PublicFileDriver {
	const client = new S3Client(config, fetchImpl);
	return {
		forTenant: (tenant) => new S3PublicFileStore(client, fetchImpl, tenant),
		name: "s3",
	};
}
