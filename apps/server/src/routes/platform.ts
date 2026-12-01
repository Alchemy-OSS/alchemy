import {
	LEGAL_DOCUMENT_LIST,
	LEGAL_VERSION,
	type LegalIndexDto,
	showLegalTemplateBanner,
} from "@alchemy/shared/legal";
import { Hono } from "hono";

import type { AppDeps } from "../types";

/** v5 public routes: live plan stock (B3) and the legal index (B6). */
export function createPlatformRoutes(
	deps: Pick<AppDeps, "availability" | "config">
) {
	const app = new Hono();

	app.get("/api/plans/availability", async (c) => {
		c.header("Cache-Control", "public, max-age=60");
		return c.json(await deps.availability.availability());
	});

	app.get("/api/legal", (c) => {
		const body: LegalIndexDto = {
			documents: LEGAL_DOCUMENT_LIST.map((doc) => ({ ...doc })),
			templateBanner: showLegalTemplateBanner({
				config: deps.config.legal,
				production: deps.config.nodeEnv === "production",
			}),
			version: LEGAL_VERSION,
		};
		c.header("Cache-Control", "public, max-age=300");
		return c.json(body);
	});

	return app;
}
