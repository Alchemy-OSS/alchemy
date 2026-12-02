import { GameServer } from "@alchemy/db/models/game-server.model";
import { getCatalogEntry } from "@alchemy/shared/addon-catalog";
import type { AddonPrice } from "@alchemy/shared/addon-prices";
import {
	BACKUP_STORAGE_ADDON_ID,
	backupStoragePrice,
	includedBackupGb,
} from "@alchemy/shared/backup-storage";

import type { AddonServerRecord, AddonStatusSource } from "./types";

/**
 * Extra backup storage (`backup-storage`): GB of offsite backup copies on
 * top of the plan's allowance. It is not a switch: the owner picks a
 * quantity in the Backups tab (`routes/backup-storage.ts`,
 * `services/backup-storage.ts`). This file is what the add-on registry
 * reads: whether the platform sells it and what a server has, from the
 * server record only.
 *
 * The orchestrator registers it with one line in `./index.ts`, namely
 * `registerAddonStatus(BACKUP_STORAGE_ADDON_ID, backupStorageStatusSource)`
 * (the id is exported by `@alchemy/shared/backup-storage`). This module
 * imports nothing from `./index` (no import cycle).
 */

/**
 * Server record field with the add-on GB, mirrored from the
 * `backup_storage` document so the server answer (`GameServerDto.addons`)
 * can show it without a second query. Written only while the server model
 * declares it (mongoose drops undeclared paths); see the report's
 * "Needed from others".
 */
export const BACKUP_STORAGE_FIELD = "backupStorageGb";

/** Whether the server model declares {@link BACKUP_STORAGE_FIELD}. */
export function backupStorageRecordReady(): boolean {
	return Boolean(GameServer.schema.path(BACKUP_STORAGE_FIELD));
}

/** Add-on GB on a server record (0: none, or the field is not declared yet). */
export function serverBackupStorageGb(server: AddonServerRecord): number {
	const value = (server as Record<string, unknown>)[BACKUP_STORAGE_FIELD];
	return typeof value === "number" && Number.isFinite(value) && value > 0
		? Math.floor(value)
		: 0;
}

/** Mirrors the add-on GB onto the server record when the model declares the field. */
export async function writeServerBackupStorageGb(
	serverId: string,
	gb: number,
	ready: () => boolean = backupStorageRecordReady
): Promise<void> {
	if (!ready()) {
		return;
	}
	await GameServer.updateOne(
		{ _id: serverId },
		gb > 0
			? { $set: { [BACKUP_STORAGE_FIELD]: gb } }
			: { $unset: { [BACKUP_STORAGE_FIELD]: 1 } }
	).exec();
}

/**
 * Whether the platform sells the add-on: its catalog entry is available
 * and the price file names the GB every plan includes (without that
 * number nothing is measured, so nothing is sold). Any billing mode: with
 * billing off the GB are kept and nothing is charged.
 */
export function backupStorageOffered(
	input: { catalogAvailable?: boolean; price?: AddonPrice } = {}
): boolean {
	const available =
		input.catalogAvailable ??
		getCatalogEntry(BACKUP_STORAGE_ADDON_ID)?.status === "available";
	return (
		available && includedBackupGb(input.price ?? backupStoragePrice()) !== null
	);
}

/** What the add-on registry reports per server (`registerAddonStatus`). */
export const backupStorageStatusSource: AddonStatusSource = {
	offered: () => backupStorageOffered(),
	status: (server) => {
		const gb = serverBackupStorageGb(server);
		return { count: gb, on: gb > 0 };
	},
};
