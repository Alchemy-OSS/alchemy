import {
	type BackupStorageDto,
	KeepBackupInputSchema,
	SetBackupStorageQuantityInputSchema,
	UpdateBackupStorageInputSchema,
} from "@alchemy/shared/backup-storage";
import { Hono } from "hono";

import { serviceUnavailable } from "../lib/errors";
import { readJson } from "../lib/validate";
import { assertPermission, serverFor } from "../services/access";
import type { BackupStorageService } from "../services/backup-storage";
import { requireUser } from "../services/session";
import type { AppDeps, AppEnv } from "../types";
import { backupIdOf } from "./backups";

/**
 * Backup storage [backups, settings, billing] (add-on `backup-storage`):
 * the allowance and its usage, the retention rule of offsite copies,
 * "keep" marks and the add-on GB. Contract in
 * `@alchemy/shared/backup-storage`. The quantity route (buying extra GB)
 * is mounted only with `sellExtraSpace`, once the add-on is released.
 */
export function createBackupStorageRoutes(
	deps: Pick<AppDeps, "apiKeys" | "auth" | "offsite">,
	options: { sellExtraSpace: boolean }
) {
	const app = new Hono<AppEnv>();
	app.use("*", requireUser(deps));

	// The add-on section names a price: left out until the add-on is released.
	const answer = (dto: BackupStorageDto): BackupStorageDto => {
		if (options.sellExtraSpace) {
			return dto;
		}
		const { addon: _hidden, ...rest } = dto;
		return rest;
	};

	const storage = (): BackupStorageService => {
		if (!deps.offsite.storage) {
			throw serviceUnavailable(
				"Backup storage is not available on this platform",
				"backup_storage_unavailable"
			);
		}
		return deps.offsite.storage;
	};

	app.get("/:id/backup-storage", async (c) => {
		const { server } = await serverFor(c, "backups");
		return c.json(answer(await storage().dto(server)));
	});

	app.patch("/:id/backup-storage", async (c) => {
		const { server } = await serverFor(c, "settings");
		const input = await readJson(c, UpdateBackupStorageInputSchema);
		return c.json(
			answer(await storage().updateSettings(server, input, c.var.user.id))
		);
	});

	// Changes what the owner pays: `billing` on top of `settings`.
	if (options.sellExtraSpace) {
		app.patch("/:id/backup-storage/quantity", async (c) => {
			const { access, server } = await serverFor(c, "settings");
			assertPermission(access, "billing");
			const input = await readJson(c, SetBackupStorageQuantityInputSchema);
			return c.json(await storage().setQuantity(server, input, c.var.user.id));
		});
	}

	app.patch("/:id/backup-storage/backups/:backupId", async (c) => {
		const { server } = await serverFor(c, "backups");
		const backupId = backupIdOf(c.req.param("backupId"));
		const { keep } = await readJson(c, KeepBackupInputSchema);
		return c.json(answer(await storage().setKeep(server, backupId, keep)));
	});

	return app;
}
