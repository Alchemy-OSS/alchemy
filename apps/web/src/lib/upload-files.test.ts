import { describe, expect, test } from "bun:test";
import { UPLOAD_REQUEST_MAX_BYTES } from "@alchemy/shared/upload-parts";

import { ApiRequestError } from "@/lib/api-request";

import { type UploadTransport, uploadFiles } from "./upload-files";

const PART = 32 * 1024 * 1024;

/** A file that says it has `size` bytes, without holding them. */
function fakeFile(name: string, size: number): File {
	const file = new File([], name);
	const slice = (from = 0, to = size) => ({ size: Math.min(to, size) - from });
	return Object.defineProperties(file, {
		size: { value: size },
		slice: { value: slice },
	});
}

function fakeTransport(failures: (ApiRequestError | null)[] = []) {
	const calls: string[] = [];
	const waits: number[] = [];
	const transport: UploadTransport = {
		request: ((method: string, path: string, body?: unknown) => {
			calls.push(`${method} ${path}${body ? ` ${JSON.stringify(body)}` : ""}`);
			if (path.endsWith("/finish")) {
				return Promise.resolve({ ok: true, uploaded: ["maps/big.zip"] });
			}
			return Promise.resolve({ ok: true, partMaxBytes: PART, uploadId: "u/1" });
		}) as UploadTransport["request"],
		send: (method, path, body, onSent) => {
			const size =
				body instanceof FormData ? body.getAll("files").length : body.size;
			calls.push(`${method} ${path} ${size}`);
			const failure = failures.shift();
			if (failure) {
				return Promise.reject(failure);
			}
			onSent(size);
			return Promise.resolve(
				JSON.stringify({
					ok: true,
					uploaded:
						body instanceof FormData
							? body.getAll("files").map((file) => (file as File).name)
							: [],
				})
			);
		},
		sleep: (ms) => {
			waits.push(ms);
			return Promise.resolve();
		},
	};
	return { calls, transport, waits };
}

const BIG = UPLOAD_REQUEST_MAX_BYTES + 1;
const START = `POST /servers/s1/files/uploads {"name":"big.zip","path":"maps","size":${BIG}}`;
const partCall = (offset: number, size: number) =>
	`PUT /servers/s1/files/uploads/u%2F1?offset=${offset} ${size}`;
const PARTS = [
	partCall(0, PART),
	partCall(PART, PART),
	partCall(2 * PART, BIG - 2 * PART),
];
const FINISH = "POST /servers/s1/files/uploads/u%2F1/finish";
const CANCEL = "DELETE /servers/s1/files/uploads/u%2F1";

describe("uploadFiles (#295)", () => {
	test("small files go in one request", async () => {
		const { calls, transport } = fakeTransport();
		const files = [new File(["a"], "a.cfg"), new File(["b"], "b.cfg")];
		const answer = await uploadFiles("s1", "cfg", files, undefined, transport);
		expect(answer).toEqual({ ok: true, uploaded: ["a.cfg", "b.cfg"] });
		expect(calls).toEqual(["POST /servers/s1/files/upload?path=cfg 2"]);
	});

	test("a large file goes in parts, with progress that only grows", async () => {
		const { calls, transport } = fakeTransport();
		const seen: number[] = [];
		const answer = await uploadFiles(
			"s1",
			"maps",
			[fakeFile("big.zip", BIG)],
			(fraction) => seen.push(fraction),
			transport
		);
		expect(answer.uploaded).toEqual(["maps/big.zip"]);
		expect(calls).toEqual([START, ...PARTS, FINISH]);
		expect(seen).toEqual([...seen].sort((a, b) => a - b));
		expect(seen.at(-1)).toBe(1);
	});

	test("a part that got no answer is sent again, and a busy API is waited for", async () => {
		const { calls, transport, waits } = fakeTransport([
			null,
			new ApiRequestError(0, "network_error", "offline"),
			new ApiRequestError(429, "upload_limit", "busy", {
				retryAfterSeconds: 3,
			}),
		]);
		const files = [fakeFile("big.zip", BIG)];
		await uploadFiles("s1", "maps", files, undefined, transport);
		const [first, second, third] = PARTS;
		expect(calls).toEqual([
			START,
			first,
			second,
			second,
			second,
			third,
			FINISH,
		] as string[]);
		expect(waits).toEqual([1000, 3000]);
	});

	test("a refused part ends the upload and cancels it on the server", async () => {
		const full = new ApiRequestError(507, "disk_full", "The disk is full");
		const { calls, transport } = fakeTransport([full]);
		const files = [fakeFile("big.zip", BIG)];
		await expect(
			uploadFiles("s1", "maps", files, undefined, transport)
		).rejects.toBe(full);
		expect(calls).toEqual([START, PARTS[0], CANCEL] as string[]);
	});
});
