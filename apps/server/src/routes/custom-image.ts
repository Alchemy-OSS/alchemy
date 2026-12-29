import { SetCustomImageInputSchema } from "@alchemy/shared/custom-image";
import { CreateCustomImageServerInputSchema } from "@alchemy/shared/custom-image-create";
import { Hono } from "hono";

import { tooManyRequests } from "../lib/errors";
import { TokenBucketLimiter } from "../lib/rate-limit";
import { readJson } from "../lib/validate";
import { assertAccountScope, serverFor } from "../services/access";
import { logActivity } from "../services/activity";
import { createCustomImageServer } from "../services/custom-image-create";
import {
	assertCanSetImage,
	assertCustomImagesOn,
	customImageOf,
	removeCustomImage,
	setCustomImage,
} from "../services/custom-images";
import { requireUser } from "../services/session";
import type { AppDeps, AppEnv } from "../types";
import { readCreateIntent } from "./server-create-guard";

/** Image lookups of one user: ten at once, then one every three minutes. */
const LOOKUPS = { capacity: 10, refillPerSecond: 1 / 180 };

/**
 * Custom server images of the bring-your-own game: mounted only when the
 * feature is released, and nothing can be set while the operator's switch
 * `CUSTOM_IMAGES_ENABLED` is off. Permission `settings`; creating a server
 * needs a session or an owner key of all servers, as every create does.
 */
export function createCustomImageRoutes(deps: AppDeps) {
	const app = new Hono<AppEnv>();
	app.use("*", requireUser(deps));
	const lookups = new TokenBucketLimiter(LOOKUPS);
	const takeLookup = (userId: string) => {
		const wait = lookups.take(userId);
		if (wait > 0) {
			throw tooManyRequests(wait);
		}
	};

	app.post("/custom-image", async (c) => {
		const { user } = c.var;
		const intent = await readCreateIntent(c);
		assertAccountScope(c.var.principal?.scope, "create servers");
		assertCustomImagesOn(deps.config);
		const input = await readJson(c, CreateCustomImageServerInputSchema);
		takeLookup(user.id);
		const { checkoutUrl, created, server } = await createCustomImageServer(
			deps,
			{ input, intent, user }
		);
		return c.json(
			{ checkoutUrl, server: deps.store.toDto(server) },
			created ? 201 : 200
		);
	});

	app.get("/:id/custom-image", async (c) => {
		const { server } = await serverFor(c, "settings");
		return c.json(customImageOf(deps.config, server));
	});

	app.put("/:id/custom-image", async (c) => {
		const { server, serverId } = await serverFor(c, "settings");
		assertCanSetImage(deps, server);
		const input = await readJson(c, SetCustomImageInputSchema);
		takeLookup(c.var.user.id);
		const body = await setCustomImage(deps, server, input);
		await logActivity({
			message: `Server image set to ${body.settings?.reference ?? input.image}`,
			metadata: { image: body.settings?.image },
			serverId,
			type: "custom_image.changed",
			userId: c.var.user.id,
		});
		return c.json(body);
	});

	app.delete("/:id/custom-image", async (c) => {
		const { server, serverId } = await serverFor(c, "settings");
		const body = await removeCustomImage(deps, server);
		if (server.customImage) {
			await logActivity({
				message: "Server image removed: the server runs its Steam app again",
				serverId,
				type: "custom_image.removed",
				userId: c.var.user.id,
			});
		}
		return c.json(body);
	});

	return app;
}
