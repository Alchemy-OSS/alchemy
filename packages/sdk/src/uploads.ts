import { ApiError, ConnectionError } from "./errors";
import type { HttpClient } from "./http";
import { sleep } from "./sleep";
import type { RequestOptions } from "./types";

/** A file to upload: its name on the server and its content. */
export interface UploadFile {
	data: Blob | ArrayBuffer | Uint8Array<ArrayBuffer> | string;
	name: string;
}

interface NamedBlob {
	blob: Blob;
	name: string;
}

/**
 * The most file bytes and files of one request: Cloudflare, in front of the
 * hosted API, refuses more than 100 MB. The same values as in the API
 * contract (a test compares them).
 */
export const REQUEST_MAX_BYTES = 90 * 1024 * 1024;
export const REQUEST_MAX_FILES = 100;
/** Tries of one part before the upload fails. */
const PART_TRIES = 4;
const RETRY_BASE_MS = 1000;
const PASSING_STATUSES = new Set([502, 503, 504]);

function passes(error: unknown): boolean {
	return (
		error instanceof ConnectionError ||
		(error instanceof ApiError && PASSING_STATUSES.has(error.status))
	);
}

/** Small files in groups that fit one request; a large file alone. */
function groups(files: UploadFile[]): NamedBlob[][] {
	const result: NamedBlob[][] = [];
	let bytes = Number.POSITIVE_INFINITY;
	for (const { data, name } of files) {
		const blob = data instanceof Blob ? data : new Blob([data]);
		const group = result.at(-1);
		bytes += blob.size;
		if (
			!group ||
			bytes > REQUEST_MAX_BYTES ||
			group.length === REQUEST_MAX_FILES
		) {
			result.push([{ blob, name }]);
			bytes = blob.size;
		} else {
			group.push({ blob, name });
		}
	}
	return result;
}

async function sendForm(
	http: HttpClient,
	id: string,
	path: string,
	files: NamedBlob[],
	options?: RequestOptions
): Promise<string[]> {
	const form = new FormData();
	for (const { blob, name } of files) {
		form.append("files", blob, name);
	}
	const response = await http.send("post", "/api/servers/{id}/files/upload", {
		...options,
		params: { id },
		query: { path },
		rawBody: form,
		transfer: true,
	});
	const { uploaded } = (await response.json()) as { uploaded: string[] };
	return uploaded;
}

/** One part, sent again after a failure that passes: that is safe for parts. */
async function sendPart(
	http: HttpClient,
	params: Record<string, string>,
	offset: number,
	part: Blob,
	options?: RequestOptions
): Promise<void> {
	for (let tries = 1; ; tries += 1) {
		try {
			await http.send("put", "/api/servers/{id}/files/uploads/{uploadId}", {
				...options,
				params,
				query: { offset },
				rawBody: part,
				transfer: true,
			});
			return;
		} catch (error) {
			if (!passes(error) || tries >= PART_TRIES) {
				throw error;
			}
			await sleep(RETRY_BASE_MS * 2 ** (tries - 1), options?.signal);
		}
	}
}

async function sendInParts(
	http: HttpClient,
	id: string,
	path: string,
	{ blob, name }: NamedBlob,
	options?: RequestOptions
): Promise<string[]> {
	const { partMaxBytes, uploadId } = await http.request(
		"post",
		"/api/servers/{id}/files/uploads",
		{
			...options,
			body: { name, path, size: blob.size },
			params: { id },
		}
	);
	const params = { id, uploadId };
	try {
		for (let offset = 0; offset < blob.size; offset += partMaxBytes) {
			const part = blob.slice(offset, offset + partMaxBytes);
			await sendPart(http, params, offset, part, options);
		}
		const { uploaded } = await http.request(
			"post",
			"/api/servers/{id}/files/uploads/{uploadId}/finish",
			{ ...options, params }
		);
		return uploaded;
	} catch (error) {
		// Frees the space on the server now instead of in an hour. Not with the
		// caller's signal: it may be what ended the upload.
		await http
			.request("delete", "/api/servers/{id}/files/uploads/{uploadId}", {
				params,
			})
			.catch(() => undefined);
		throw error;
	}
}

/** Uploads files into a folder, in as many requests as their sizes need. */
export async function uploadFiles(
	http: HttpClient,
	id: string,
	path: string,
	files: UploadFile[],
	options?: RequestOptions
): Promise<{ ok: true; uploaded: string[] }> {
	const uploaded: string[] = [];
	for (const group of groups(files)) {
		const [first] = group;
		const large = first && first.blob.size > REQUEST_MAX_BYTES ? first : null;
		uploaded.push(
			...(await (large
				? sendInParts(http, id, path, large, options)
				: sendForm(http, id, path, group, options)))
		);
	}
	return { ok: true, uploaded };
}
