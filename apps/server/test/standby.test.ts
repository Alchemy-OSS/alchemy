import { describe, expect, test } from "bun:test";
import { standbyFetch } from "../src/lib/standby";

describe("standby API (#67)", () => {
	const inner = (_request: Request, _server: null) =>
		new Response("ok", { status: 200 });
	const fetch = standbyFetch(inner);

	test("plain requests reach the app", async () => {
		const response = await fetch(new Request("http://x/health"), null);
		expect(response.status).toBe(200);
		expect(await response.text()).toBe("ok");
	});

	test("live connection upgrades are refused with a retry hint", async () => {
		for (const upgrade of ["websocket", "WebSocket"]) {
			const response = await fetch(
				new Request("http://x/ws", { headers: { upgrade } }),
				null
			);
			expect(response.status).toBe(503);
			expect(response.headers.get("retry-after")).toBe("5");
		}
	});
});
