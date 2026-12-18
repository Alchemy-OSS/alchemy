import type { Context, Hono } from "hono";

import { conflict, notFound } from "../lib/errors";
import { createLogger } from "../lib/logger";
import { priceWatchAdmin } from "../price-watch/admin-view";
import { mongoNoticeStore } from "../price-watch/notice-store";
import { mongoPriceWatchStore } from "../price-watch/store";
import type { AppDeps, AppEnv } from "../types";

const log = createLogger("admin.price-watch");

/**
 * Operator price watch routes (mounted on `/api/admin` for ADMIN_EMAILS
 * sessions and `/internal/admin/v1` for ADMIN_TOKEN):
 *
 * - `GET /price-watch`: every item's cost, price and margin, what is
 *   paused, FX, price book versions and notices;
 * - `POST /price-watch/run`: run the watch now (with the Azure check, or
 *   the Azure check alone where Hetzner billing does not apply);
 * - `POST /price-watch/accept`: run it now and accept the prices Hetzner
 *   returns even when the sanity guard would refuse them (after checking
 *   them by hand).
 */
export function mountPriceWatch<
	E extends AppEnv | { Variables: { operator: string } },
>(
	app: Hono<E>,
	deps: Pick<AppDeps, "priceWatch">,
	actor: (c: Context<E>) => string
) {
	const watch = () => {
		if (!deps.priceWatch) {
			throw notFound();
		}
		return deps.priceWatch;
	};
	app.get("/price-watch", async (c) =>
		c.json(
			await priceWatchAdmin(
				{ notices: mongoNoticeStore, store: mongoPriceWatchStore },
				watch().summary()
			)
		)
	);
	const runNow = (trustFetched: boolean) =>
		app.post(
			trustFetched ? "/price-watch/accept" : "/price-watch/run",
			async (c) => {
				const priceWatch = watch();
				// Without Hetzner billing a run is the read-only Azure check; the
				// accept step concerns Hetzner prices only.
				if (!priceWatch.applicable && (trustFetched || !priceWatch.azure)) {
					throw conflict(
						"The price watch does not apply here (no real Hetzner billing)",
						"not_applicable"
					);
				}
				log.info("price watch run requested", {
					actor: actor(c),
					trustFetched,
				});
				if (!(await priceWatch.runNow({ trustFetched }))) {
					throw conflict(
						"The price watch is running on this or another instance; try again in a minute",
						"price_watch_busy"
					);
				}
				return c.json({ summary: priceWatch.summary() });
			}
		);
	runNow(false);
	runNow(true);
}
