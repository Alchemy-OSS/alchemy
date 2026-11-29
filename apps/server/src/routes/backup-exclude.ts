import {
	BACKUP_EXCLUDE_PRESETS,
	type BackupExcludeResponse,
	SetBackupExcludeInputSchema,
} from "@alchemy/shared/backup-exclude";
import { Hono } from "hono";

import { readJson } from "../lib/validate";
import { serverFor } from "../services/access";
import { logActivity } from "../services/activity";
import { requireUser } from "../services/session";
import type { AppDeps, AppEnv } from "../types";

/** Plain-words summary for the activity log ("Logs, Caches and 2 own patterns"). */
export function backupExcludeSummary(response: BackupExcludeResponse): string {
	const { patterns, presets } = response.settings;
	const parts = BACKUP_EXCLUDE_PRESETS.filter((preset) =>
		presets.includes(preset.id)
	).map((preset) => preset.label);
	if (patterns.length > 0) {
		parts.push(
			`${patterns.length} own pattern${patterns.length === 1 ? "" : "s"}`
		);
	}
	return parts.length === 0 ? "nothing" : parts.join(", ");
}

/**
 * What backups leave out [backups] (feature "backup-exclude"; older agents
 * get 409 `agent_outdated`, a sleeping server the usual offline error). The
 * list lives on the agent; see `@alchemy/shared/backup-exclude`.
 */
export function createBackupExcludeRoutes(deps: AppDeps) {
	const { hub } = deps;
	const app = new Hono<AppEnv>();
	app.use("*", requireUser(deps));

	app.get("/:id/backups/exclude", async (c) => {
		const { serverId } = await serverFor(c, "backups");
		const body: BackupExcludeResponse = await hub.call(
			serverId,
			"backup.getExclude",
			{}
		);
		return c.json(body);
	});

	app.put("/:id/backups/exclude", async (c) => {
		const { serverId } = await serverFor(c, "backups");
		const settings = await readJson(c, SetBackupExcludeInputSchema);
		const body: BackupExcludeResponse = await hub.call(
			serverId,
			"backup.setExclude",
			{ settings }
		);
		await logActivity({
			message: `Backups now leave out: ${backupExcludeSummary(body)}`,
			metadata: {
				patterns: body.settings.patterns.length,
				presets: body.settings.presets,
			},
			serverId,
			type: "backup.exclude",
			userId: c.var.user.id,
		});
		return c.json(body);
	});

	return app;
}
