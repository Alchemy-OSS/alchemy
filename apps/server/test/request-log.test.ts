import { describe, expect, test } from "bun:test";
import type { DrainContext } from "evlog";

import { setActiveLogDrains } from "../src/lib/log-drains";
import { createTestApp } from "./helpers/app";
import { waitFor } from "./helpers/wait";

describe("request log levels", () => {
	test("a refused request is a warning, a crash stays an error", async () => {
		const drained: DrainContext[] = [];
		setActiveLogDrains({
			drain: (ctx) => {
				drained.push(ctx);
			},
			flush: () => Promise.resolve(),
			kinds: [],
		});
		try {
			// Outside production the middleware drain carries LOG_DRAIN.
			const { app } = createTestApp({ config: { nodeEnv: "development" } });
			app.get("/boom", () => {
				throw new Error("boom");
			});
			expect((await app.request("/api/servers")).status).toBe(401);
			expect((await app.request("/boom")).status).toBe(500);
			await waitFor(() => drained.length >= 2);
			const seen = drained.map(({ event }) => [
				event.path,
				event.status,
				event.level,
			]);
			expect(seen).toContainEqual(["/api/servers", 401, "warn"]);
			expect(seen).toContainEqual(["/boom", 500, "error"]);
		} finally {
			setActiveLogDrains(null);
		}
	});
});
