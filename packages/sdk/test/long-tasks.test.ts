import { describe, expect, test } from "bun:test";
import { CAPABILITIES, CAPABILITIES_HEADER } from "../src/http";
import { ApiError, ConnectionError } from "../src/index";
import { apiError, client, json } from "./fake-fetch";

/**
 * #242: work that outlives its request (extract, version change, modpack)
 * answers 202 with a task; the client reads the task until it ends.
 */

const TASK = "0123456789abcdef01234567";
const TASK_URL = `https://api.test/api/servers/s1/tasks?task=${TASK}`;

const ARCHIVE = { destination: "", path: "world.zip" };

const started = () =>
	json({ longTask: { id: TASK, serverId: "s1" } }, { status: 202 });

function task(status: string, answer?: { body: unknown; status: number }) {
	return json({
		tasks: [
			{
				error: null,
				finishedAt: null,
				id: TASK,
				startedAt: "2026-11-28T00:00:00.000Z",
				status,
				title: "Extracting world.zip",
				...(answer && {
					answer: { body: JSON.stringify(answer.body), status: answer.status },
				}),
			},
		],
	});
}

const extract = (sdk: ReturnType<typeof client>["client"]) =>
	sdk.files.extract("s1", ARCHIVE);

describe("long tasks", () => {
	test("a change is followed to its end and answers as if it had waited", async () => {
		const { calls, client: sdk } = client([
			started(),
			task("done", { body: { ok: true }, status: 200 }),
		]);
		expect(await extract(sdk)).toEqual({ ok: true });
		expect(calls.map((call) => call.method)).toEqual(["POST", "GET"]);
		expect(calls[1]?.url).toBe(TASK_URL);
		expect(calls[0]?.headers.get(CAPABILITIES_HEADER)).toBe(
			`${CAPABILITIES},long-tasks`
		);
	});

	test("work that fails later throws the error of the request", async () => {
		const { client: sdk } = client([
			started(),
			task("failed", {
				body: { error: { code: "disk_full", message: "The disk is full" } },
				status: 409,
			}),
		]);
		const error = await extract(sdk).catch((e) => e);
		expect(error).toBeInstanceOf(ApiError);
		expect(error.code).toBe("disk_full");
		expect(error.status).toBe(409);
		expect(error.path).toBe("/api/servers/{id}/files/extract");
	});

	test("a read that fails does not end the wait, and the work starts once", async () => {
		const { calls, client: sdk } = client(
			[
				started(),
				new TypeError("socket hang up"),
				task("done", { body: { ok: true }, status: 200 }),
			],
			{ maxRetries: 0 }
		);
		expect(await extract(sdk)).toEqual({ ok: true });
		expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
	});

	test("no access to the task any more ends the wait", async () => {
		const { client: sdk } = client([started(), apiError(403, "forbidden")]);
		const error = await extract(sdk).catch((e) => e);
		expect(error).toBeInstanceOf(ApiError);
		expect(error.code).toBe("forbidden");
	});

	test("a task without an answer says so", async () => {
		const { client: sdk } = client([started(), json({ tasks: [] })]);
		const error = await extract(sdk).catch((e) => e);
		expect(error.code).toBe("task_lost");
	});

	test("the caller's signal ends the wait", async () => {
		const { calls, client: sdk } = client([started()]);
		const stop = new AbortController();
		const result = sdk.files
			.extract("s1", ARCHIVE, { signal: stop.signal })
			.catch((e) => e);
		stop.abort(new Error("stopped by the test"));
		expect((await result).message).toBe("stopped by the test");
		expect(calls).toHaveLength(1);
	});

	test("a 202 without a task is the answer itself", async () => {
		const queued = { ok: true, result: { queued: true } };
		const { calls, client: sdk } = client([json(queued, { status: 202 })]);
		expect(await sdk.json("post", "/api/servers/s1/power")).toEqual(queued);
		expect(calls).toHaveLength(1);
	});

	test("a caller with a capabilities header of their own gets the 202", async () => {
		const { client: sdk } = client([started()]);
		expect(
			await sdk.json("post", "/api/servers/s1/files/extract", {
				headers: { [CAPABILITIES_HEADER]: "long-tasks" },
			})
		).toEqual({ longTask: { id: TASK, serverId: "s1" } });
	});

	test("a change that gets no answer is not sent again", async () => {
		const { calls, client: sdk } = client([new TypeError("socket hang up")]);
		await expect(extract(sdk)).rejects.toThrow(ConnectionError);
		expect(calls).toHaveLength(1);
	});
});
