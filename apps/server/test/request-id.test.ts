import { describe, expect, test } from "bun:test";
import { Hono } from "hono";

import {
	currentRequestId,
	setRequestUser,
	traceFields,
} from "../src/lib/request-context";
import { requestId } from "../src/lib/request-id";
import { pageForLog } from "../src/routes/client-errors";
import type { AppEnv } from "../src/types";

function makeApp() {
	const app = new Hono<AppEnv>();
	app.use("*", requestId());
	app.get("/ok", async (c) => {
		await Promise.resolve();
		setRequestUser("user-1");
		return c.json({
			fields: traceFields(),
			inContext: currentRequestId(),
			variable: c.get("requestId"),
		});
	});
	app.get("/proxied", () => fetch("data:text/plain,hello"));
	app.onError((_error, c) => c.json({ error: "boom" }, 500));
	app.get("/boom", () => {
		throw new Error("boom");
	});
	return app;
}

describe("request id middleware", () => {
	test("generates an id and returns it", async () => {
		const res = await makeApp().request("/ok");
		const id = res.headers.get("x-request-id");
		expect(id).toBeTruthy();
		const body = (await res.json()) as {
			fields: { requestId?: string; userId?: string };
			inContext: string;
			variable: string;
		};
		expect(body.variable).toBe(id as string);
		expect(body.inContext).toBe(id as string);
		expect(body.fields).toEqual({ requestId: id as string, userId: "user-1" });
	});

	test("accepts a well formed incoming id", async () => {
		const res = await makeApp().request("/ok", {
			headers: { "x-request-id": "web-1234abcd" },
		});
		expect(res.headers.get("x-request-id")).toBe("web-1234abcd");
	});

	test("replaces a malformed incoming id", async () => {
		const res = await makeApp().request("/ok", {
			headers: { "x-request-id": "bad id\twith spaces" },
		});
		const id = res.headers.get("x-request-id");
		expect(id).not.toBe("bad id\twith spaces");
		expect(id?.length).toBeGreaterThanOrEqual(8);
	});

	test("two requests get different ids", async () => {
		const app = makeApp();
		const a = await app.request("/ok");
		const b = await app.request("/ok");
		expect(a.headers.get("x-request-id")).not.toBe(
			b.headers.get("x-request-id")
		);
	});

	test("the id is on errors, 404s and proxied responses", async () => {
		const app = makeApp();
		for (const path of ["/boom", "/missing", "/proxied"]) {
			const res = await app.request(path);
			expect(res.headers.get("x-request-id")).toBeTruthy();
		}
	});

	test("no context outside a request", () => {
		expect(currentRequestId()).toBeUndefined();
		expect(traceFields()).toEqual({});
	});
});

describe("pageForLog", () => {
	test("drops query, hash and invite tokens", () => {
		expect(pageForLog("https://alchemy.titan.tf/a?x=1#h")).toBe(
			"https://alchemy.titan.tf/a"
		);
		expect(pageForLog("https://alchemy.titan.tf/invite/secret123")).toBe(
			"https://alchemy.titan.tf/invite/[redacted]"
		);
		expect(pageForLog(undefined)).toBeUndefined();
	});
});
