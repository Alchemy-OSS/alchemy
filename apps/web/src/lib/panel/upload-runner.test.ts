import { describe, expect, test } from "bun:test";

import { ApiRequestError } from "@/lib/api-request";
import type { PendingUpload } from "./dropped-files";
import { type UploadItem, UploadRunner } from "./upload-runner";

const files = (count: number): PendingUpload[] =>
	Array.from({ length: count }, (_, index) => ({
		file: new File(["x"], `${index}.txt`),
		relativeDir: "",
	}));

/** Lets every promise that is ready run. */
async function settle(): Promise<void> {
	await new Promise<void>((resolve) => {
		setImmediate(resolve);
	});
}

/** A runner against an API that takes `burst` uploads, then answers `refusal`. */
function setup(burst: number, refusal: ApiRequestError) {
	const timers: { ms: number; run: () => void }[] = [];
	const settled: string[][] = [];
	const state = { items: [] as UploadItem[], left: burst, requests: 0 };
	const runner = new UploadRunner({
		later: (run, ms) => {
			const timer = { ms, run };
			timers.push(timer);
			return () => {
				const index = timers.indexOf(timer);
				if (index !== -1) {
					timers.splice(index, 1);
				}
			};
		},
		onChange: (items) => {
			state.items = items;
		},
		onSettled: (dirs) => {
			settled.push(dirs);
		},
		send: () => {
			state.requests += 1;
			if (state.left === 0) {
				return Promise.reject(refusal);
			}
			state.left -= 1;
			return Promise.resolve();
		},
	});
	const count = (status: UploadItem["status"]) =>
		state.items.filter((item) => item.status === status).length;
	return { count, runner, settled, state, timers };
}

const rateLimited = new ApiRequestError(429, "rate_limited", "Too many", {
	retryAfterSeconds: 2,
});

describe("UploadRunner", () => {
	test("waits as long as the API says, then goes on by itself", async () => {
		const { count, runner, settled, state, timers } = setup(30, rateLimited);
		runner.enqueue(files(50), "plugins");
		await settle();
		expect(count("done")).toBe(30);
		expect(count("queued")).toBe(20);
		expect(count("error")).toBe(0);
		expect(timers.map((timer) => timer.ms)).toEqual([2000]);
		expect(settled).toEqual([]);

		// Nothing is sent during the wait, not even for new files.
		const { requests } = state;
		runner.enqueue(files(1), "plugins");
		await settle();
		expect(state.requests).toBe(requests);

		state.left = 30;
		timers[0]?.run();
		await settle();
		expect(count("done")).toBe(51);
		expect(timers).toEqual([]);
		expect(settled).toEqual([["plugins"]]);
	});

	test("too many uploads at once: a wait of a few seconds", async () => {
		const { count, runner, timers } = setup(
			0,
			new ApiRequestError(429, "upload_limit", "At most 3 uploads")
		);
		runner.enqueue(files(1), "");
		await settle();
		expect(count("queued")).toBe(1);
		expect(timers.map((timer) => timer.ms)).toEqual([3000]);
	});

	test("any other error marks the file failed; Retry sends it again", async () => {
		const { count, runner, state, timers } = setup(
			0,
			new ApiRequestError(507, "disk_full", "The disk is full")
		);
		runner.enqueue(files(2), "");
		await settle();
		expect(count("error")).toBe(2);
		expect(state.items[0]?.error).toBe("The disk is full");
		expect(timers).toEqual([]);

		state.left = 2;
		runner.retryFailed();
		await settle();
		expect(count("done")).toBe(2);
	});

	test("clear and dismiss work during a wait", async () => {
		const { count, runner, settled, state } = setup(1, rateLimited);
		runner.enqueue(files(2), "maps");
		await settle();
		runner.clearFinished();
		expect(state.items).toHaveLength(1);
		expect(count("queued")).toBe(1);
		expect(settled).toEqual([]);

		runner.dismiss(state.items[0]?.id ?? "");
		expect(state.items).toEqual([]);
		// The listing still learns about the file that did arrive.
		expect(settled).toEqual([["maps"]]);
	});
});
