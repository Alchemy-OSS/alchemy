import {
	XpromoClickInputSchema,
	XpromoQuerySchema,
} from "@alchemy/shared/xpromo";
import { Hono } from "hono";

import { tooManyRequests } from "../lib/errors";
import { readJson, readQuery } from "../lib/validate";
import { requireUser } from "../services/session";
import { recordXpromoClick } from "../services/xpromo";
import type { AppDeps, AppEnv } from "../types";

/**
 * Renown cross-promo for signed-in users (`@alchemy/shared/xpromo`):
 * `GET /api/xpromo?surface=` resolves what one surface shows now, and
 * `POST /api/xpromo/clicks` counts a click. Session only; the click
 * limiter is keyed by user id in memory, and the stored counter holds no
 * user id, IP or user agent.
 */
export function createXpromoRoutes(
	deps: Pick<AppDeps, "apiKeys" | "auth" | "limits" | "xpromo">
) {
	const app = new Hono<AppEnv>();
	app.use("/api/xpromo", requireUser(deps));
	app.use("/api/xpromo/*", requireUser(deps));

	app.get("/api/xpromo", async (c) => {
		const { surface } = readQuery(c, XpromoQuerySchema);
		c.header("Cache-Control", "private, max-age=300");
		return c.json(await deps.xpromo.promo(surface));
	});

	app.post("/api/xpromo/clicks", async (c) => {
		const wait = deps.limits.xpromoClicks.take(c.var.user.id);
		if (wait > 0) {
			throw tooManyRequests(wait);
		}
		const input = await readJson(c, XpromoClickInputSchema);
		await recordXpromoClick(input);
		return c.json({ ok: true as const });
	});

	return app;
}
