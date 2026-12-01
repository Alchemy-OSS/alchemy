import { UnresponsiveSettingsInputSchema } from "@alchemy/shared/unresponsive";
import { Hono } from "hono";

import { applyRuntimeConfig } from "../lib/apply-config";
import { notFound } from "../lib/errors";
import { readJson } from "../lib/validate";
import { serverFor } from "../services/access";
import { logActivity } from "../services/activity";
import { requireUser } from "../services/session";
import {
	UNRESPONSIVE_SETTING_ACTIVITY,
	unresponsiveSettingMessage,
	unresponsiveSettingsDto,
} from "../services/unresponsive";
import type { AppDeps, AppEnv } from "../types";

/**
 * Hung server detection setting (parity gap 11): what happens when the
 * running game stops answering. Permission `settings`.
 */
export function createUnresponsiveRoutes(deps: AppDeps) {
	const app = new Hono<AppEnv>();
	app.use("*", requireUser(deps));

	app.get("/:id/unresponsive", async (c) => {
		const { server } = await serverFor(c, "settings");
		return c.json(unresponsiveSettingsDto(server));
	});

	app.put("/:id/unresponsive", async (c) => {
		const { serverId } = await serverFor(c, "settings");
		const { action } = await readJson(c, UnresponsiveSettingsInputSchema);
		const updated = await deps.store.update(serverId, {
			$set: { unresponsive: { action } },
		});
		if (!updated) {
			throw notFound("Server not found");
		}
		// The agent picks the setting up without a game restart.
		await applyRuntimeConfig(deps, updated, { restart: false });
		await logActivity({
			message: unresponsiveSettingMessage(action),
			metadata: { action },
			serverId,
			type: UNRESPONSIVE_SETTING_ACTIVITY,
			userId: c.var.user.id,
		});
		return c.json(unresponsiveSettingsDto(updated));
	});

	return app;
}
