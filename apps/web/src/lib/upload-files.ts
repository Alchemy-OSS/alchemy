import {
	planUpload,
	type StartUploadInput,
	type StartUploadResponse,
} from "@alchemy/shared/upload-parts";

import {
	ApiRequestError,
	apiAddress,
	apiErrorFromBody,
	request,
} from "@/lib/api-request";
import { sendWithWaits } from "@/lib/panel/rate-limit";

export interface UploadAnswer {
	ok: true;
	uploaded: string[];
}

/** How uploads reach the API; the tests pass their own. */
export interface UploadTransport {
	request: typeof request;
	/** Sends bytes or a form; `onSent` hears how many bytes are on their way. */
	send: (
		method: "POST" | "PUT",
		path: string,
		body: Blob | FormData,
		onSent: (bytes: number) => void
	) => Promise<string>;
	sleep: (ms: number) => Promise<void>;
}

const enc = encodeURIComponent;
/** Tries of one part before the upload fails. */
const PART_TRIES = 4;
const RETRY_BASE_MS = 1000;
/** No answer, or an edge or API that is restarting: sending again can help. */
const PASSING_STATUSES = new Set([0, 502, 503, 504]);

/** A request with upload progress (fetch has none). */
function sendWithProgress(
	method: string,
	path: string,
	body: Blob | FormData,
	onSent: (bytes: number) => void
): Promise<string> {
	return new Promise((resolve, reject) => {
		const xhr = new XMLHttpRequest();
		xhr.open(method, apiAddress(path));
		xhr.withCredentials = true;
		xhr.upload.onprogress = (event) => onSent(event.loaded);
		xhr.onload = () => {
			if (xhr.status >= 200 && xhr.status < 300) {
				resolve(xhr.responseText);
			} else {
				reject(apiErrorFromBody(xhr.status, xhr.responseText));
			}
		};
		xhr.onerror = () =>
			reject(
				new ApiRequestError(0, "network_error", "Network error during upload")
			);
		xhr.send(body);
	});
}

const BROWSER: UploadTransport = {
	request,
	send: sendWithProgress,
	sleep: (ms) =>
		new Promise((resolve) => {
			setTimeout(resolve, ms);
		}),
};

/** One part, sent again after a failure that passes. */
async function sendPart(
	transport: UploadTransport,
	path: string,
	part: Blob,
	onSent: (bytes: number) => void
): Promise<void> {
	for (let tries = 1; ; tries += 1) {
		try {
			// biome-ignore lint/performance/noAwaitInLoops: one try after another on purpose.
			await sendWithWaits(
				() => transport.send("PUT", path, part, onSent),
				transport.sleep
			);
			return;
		} catch (error) {
			const passing =
				error instanceof ApiRequestError && PASSING_STATUSES.has(error.status);
			if (!passing || tries >= PART_TRIES) {
				throw error;
			}
			await transport.sleep(RETRY_BASE_MS * 2 ** (tries - 1));
		}
	}
}

async function uploadInParts(
	transport: UploadTransport,
	serverId: string,
	dir: string,
	file: File,
	onSent: (bytes: number) => void
): Promise<string[]> {
	const uploads = `/servers/${serverId}/files/uploads`;
	const start: StartUploadInput = {
		name: file.webkitRelativePath || file.name,
		path: dir,
		size: file.size,
	};
	const { partMaxBytes, uploadId } =
		await transport.request<StartUploadResponse>("POST", uploads, start);
	const upload = `${uploads}/${enc(uploadId)}`;
	try {
		for (let offset = 0; offset < file.size; offset += partMaxBytes) {
			const part = file.slice(offset, offset + partMaxBytes);
			// biome-ignore lint/performance/noAwaitInLoops: the parts go one after another.
			await sendPart(transport, `${upload}?offset=${offset}`, part, (bytes) =>
				onSent(offset + Math.min(bytes, part.size))
			);
		}
		const { uploaded } = await transport.request<UploadAnswer>(
			"POST",
			`${upload}/finish`
		);
		return uploaded;
	} catch (error) {
		// Frees the space on the server now instead of in an hour.
		await transport.request("DELETE", upload).catch(() => undefined);
		throw error;
	}
}

/**
 * Upload files into a folder, with progress from 0 to 1. Large files go in
 * parts and the rest in requests of a size that Cloudflare lets through
 * (#295).
 */
export async function uploadFiles(
	serverId: string,
	dir: string,
	files: File[],
	onProgress?: (fraction: number) => void,
	transport: UploadTransport = BROWSER
): Promise<UploadAnswer> {
	const total = files.reduce((sum, file) => sum + file.size, 0);
	const uploaded: string[] = [];
	let done = 0;
	const report = (bytes: number) => {
		if (total > 0) {
			onProgress?.(Math.min(1, (done + bytes) / total));
		}
	};
	for (const step of planUpload(files)) {
		if ("inParts" in step) {
			const file = step.inParts;
			uploaded.push(
				// biome-ignore lint/performance/noAwaitInLoops: one request after another, in order.
				...(await uploadInParts(transport, serverId, dir, file, report))
			);
			done += file.size;
			continue;
		}
		const form = new FormData();
		for (const file of step.files) {
			// webkitRelativePath preserves folder structure for directory drops
			form.append("files", file, file.webkitRelativePath || file.name);
		}
		const answer: UploadAnswer = JSON.parse(
			await transport.send(
				"POST",
				`/servers/${serverId}/files/upload?path=${enc(dir)}`,
				form,
				report
			)
		);
		uploaded.push(...answer.uploaded);
		done += step.files.reduce((sum, file) => sum + file.size, 0);
	}
	return { ok: true, uploaded };
}
