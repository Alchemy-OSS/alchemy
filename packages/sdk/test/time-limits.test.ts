import { afterEach, describe, expect, spyOn, test } from "bun:test";

import { Alchemy, TimeoutError } from "../src/index";
import { KEY } from "./fake-fetch";

/**
 * Time limits of requests. #242: a change has longer than a read. #243: a
 * file transfer takes as long as it needs.
 */

const LIMIT_MS = 100;
/** Sent well after the limit has passed. */
const LATE_MS = 400;

const servers: { stop: (force?: boolean) => unknown }[] = [];
afterEach(() => {
	for (const server of servers.splice(0)) {
		server.stop(true);
	}
});

const later = (ms: number) =>
	new Promise<void>((resolve) => {
		setTimeout(resolve, ms);
	});

/** A real server, because only a real transfer shows a limit cut it off. */
function serve(
	handler: (request: Request) => Promise<Response> | Response,
	timeoutMs?: number
) {
	const server = Bun.serve({ fetch: handler, port: 0 });
	servers.push(server);
	return new Alchemy({
		apiKey: KEY,
		baseUrl: `http://localhost:${server.port}`,
		maxRetries: 0,
		timeoutMs,
	});
}

/** A file whose first half arrives at once and the rest after the limit. */
function slowFile(): Response {
	return new Response(
		new ReadableStream({
			async start(controller) {
				const text = new TextEncoder();
				controller.enqueue(text.encode("first "));
				await later(LATE_MS);
				try {
					controller.enqueue(text.encode("second"));
					controller.close();
				} catch {
					// The client ended the download.
				}
			},
		})
	);
}

describe("file transfers", () => {
	test("a download goes on after the client's time limit", async () => {
		const sdk = serve(slowFile, LIMIT_MS);
		const response = await sdk.files.download("s1", "world.zip");
		expect(await response.text()).toBe("first second");
	});

	test("a download that never starts still ends at the limit", async () => {
		const sdk = serve(async () => {
			await later(LATE_MS);
			return new Response("late");
		}, LIMIT_MS);
		await expect(sdk.files.download("s1", "world.zip")).rejects.toThrow(
			TimeoutError
		);
	});

	test("timeoutMs of the call limits the whole download", async () => {
		const sdk = serve(slowFile);
		const read = async () => {
			const response = await sdk.files.download("s1", "world.zip", {
				timeoutMs: LIMIT_MS,
			});
			return await response.text();
		};
		await expect(read()).rejects.toThrow();
	});

	test("an upload goes on after the client's time limit", async () => {
		const sdk = serve(async () => {
			await later(LATE_MS);
			return Response.json({ ok: true, uploaded: ["a.txt"] });
		}, LIMIT_MS);
		const files = [{ data: "hello", name: "a.txt" }];
		expect((await sdk.files.upload("s1", "", files)).uploaded).toEqual([
			"a.txt",
		]);
		await expect(
			sdk.files.upload("s1", "", files, { timeoutMs: LIMIT_MS })
		).rejects.toThrow(TimeoutError);
	});
});

describe("other requests", () => {
	test("a change gets a longer limit than a read, and a set limit wins", async () => {
		const timeout = spyOn(AbortSignal, "timeout");
		try {
			const sdk = serve(() => Response.json({ ok: true }));
			await sdk.json("get", "/api/servers");
			await sdk.json("post", "/api/servers/s1/reinstall");
			await sdk.json("post", "/api/servers/s1/reinstall", { timeoutMs: 5000 });
			expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([
				30_000, 120_000, 5000,
			]);
		} finally {
			timeout.mockRestore();
		}
	});
});
