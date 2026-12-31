import { describe, expect, test } from "bun:test";
import {
	UPLOAD_REQUEST_MAX_BYTES,
	UPLOAD_REQUEST_MAX_FILES,
} from "@alchemy/shared/upload-parts";

import { REQUEST_MAX_BYTES, REQUEST_MAX_FILES } from "../src/uploads";
import { apiError, client, json } from "./fake-fetch";

const PART = 32 * 1024 * 1024;
const BIG = REQUEST_MAX_BYTES + 1;

/** A file that says it has `size` bytes, without holding them. */
function fakeBlob(size: number): Blob {
	return Object.defineProperties(new Blob([]), { size: { value: size } });
}

const started = () => json({ partMaxBytes: PART, uploadId: "u/1" });
const ok = () => json({ ok: true });
const done = () => json({ ok: true, uploaded: ["maps/big.zip"] });
const uploads = "https://api.test/api/servers/s1/files/uploads";
const START = `POST ${uploads}`;
const PARTS = [0, PART, 2 * PART].map(
	(offset) => `PUT ${uploads}/u%2F1?offset=${offset}`
);
const FINISH = `POST ${uploads}/u%2F1/finish`;
const CANCEL = `DELETE ${uploads}/u%2F1`;

const lines = (calls: { method: string; url: string }[]) =>
	calls.map(({ method, url }) => `${method} ${url}`);

describe("files.upload (#295)", () => {
	test("the limits of one request are the API's", () => {
		expect(REQUEST_MAX_BYTES).toBe(UPLOAD_REQUEST_MAX_BYTES);
		expect(REQUEST_MAX_FILES).toBe(UPLOAD_REQUEST_MAX_FILES);
	});

	test("small files share requests that are not too large", async () => {
		const { calls, client: sdk } = client([
			json({ ok: true, uploaded: ["a", "b"] }),
			json({ ok: true, uploaded: ["c"] }),
		]);
		const half = fakeBlob(REQUEST_MAX_BYTES / 2);
		const files = ["a", "b", "c"].map((name) => ({ data: half, name }));
		const answer = await sdk.files.upload("s1", "maps", files);
		expect(answer).toEqual({ ok: true, uploaded: ["a", "b", "c"] });
		const form = "POST https://api.test/api/servers/s1/files/upload?path=maps";
		expect(lines(calls)).toEqual([form, form]);
	});

	test("a large file goes in parts", async () => {
		const { calls, client: sdk } = client([started(), ok, ok, ok, done()]);
		const files = [{ data: fakeBlob(BIG), name: "big.zip" }];
		const answer = await sdk.files.upload("s1", "maps", files);
		expect(answer.uploaded).toEqual(["maps/big.zip"]);
		expect(lines(calls)).toEqual([START, ...PARTS, FINISH]);
		expect(JSON.parse(calls[0]?.body ?? "")).toEqual({
			name: "big.zip",
			path: "maps",
			size: BIG,
		});
	});

	test("a part that got no answer is sent again", async () => {
		const { calls, client: sdk } = client([
			started(),
			new Error("connection reset"),
			ok,
			ok,
			ok,
			done(),
		]);
		const files = [{ data: fakeBlob(BIG), name: "big.zip" }];
		await sdk.files.upload("s1", "maps", files);
		expect(lines(calls)).toEqual([
			START,
			PARTS[0],
			...PARTS,
			FINISH,
		] as string[]);
	});

	test("a refused part cancels the upload", async () => {
		const { calls, client: sdk } = client([
			started(),
			apiError(507, "disk_full"),
			ok,
		]);
		const files = [{ data: fakeBlob(BIG), name: "big.zip" }];
		await expect(sdk.files.upload("s1", "maps", files)).rejects.toMatchObject({
			code: "disk_full",
			status: 507,
		});
		expect(lines(calls)).toEqual([START, PARTS[0], CANCEL] as string[]);
	});
});
