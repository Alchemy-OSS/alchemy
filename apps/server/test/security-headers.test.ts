import { describe, expect, test } from "bun:test";
import { Hono } from "hono";

import { securityHeaders } from "../src/lib/security-headers";

/** #90: every API answer carries the browser security headers. */
describe("securityHeaders", () => {
	const app = new Hono();
	app.use("*", securityHeaders());
	app.get("/ok", (c) => c.json({ ok: true }));
	app.get("/file", (c) =>
		c.body("data", 200, {
			"Content-Disposition": 'attachment; filename="a.txt"',
		})
	);
	app.get("/boom", () => {
		throw new Error("boom");
	});
	app.onError((_error, c) => c.json({ error: "internal" }, 500));

	for (const path of ["/ok", "/boom", "/missing"]) {
		test(`sets the headers on ${path}`, async () => {
			const res = await app.request(path);
			expect(res.headers.get("x-frame-options")).toBe("DENY");
			expect(res.headers.get("content-security-policy")).toBe(
				"frame-ancestors 'none'"
			);
			expect(res.headers.get("strict-transport-security")).toBe(
				"max-age=31536000"
			);
			expect(res.headers.get("x-content-type-options")).toBe("nosniff");
			expect(res.headers.get("referrer-policy")).toBe("no-referrer");
		});
	}

	test("a download can start in a hidden frame of the panel", async () => {
		const res = await app.request("/file");
		expect(res.headers.get("x-frame-options")).toBeNull();
		expect(res.headers.get("content-security-policy")).toBeNull();
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
	});

	test("leaves cross-origin isolation off (panel and docs call the API)", async () => {
		const res = await app.request("/ok");
		expect(res.headers.get("cross-origin-resource-policy")).toBeNull();
		expect(res.headers.get("cross-origin-opener-policy")).toBeNull();
		expect(res.headers.get("cross-origin-embedder-policy")).toBeNull();
	});
});
