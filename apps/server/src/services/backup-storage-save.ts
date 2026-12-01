import { BACKUP_STORAGE_ADDON_ID } from "@alchemy/shared/backup-storage";

import type { CreditsSubscription } from "../addons/credits-renewal";
import { createLogger, errorMessage } from "../lib/logger";
import type { logActivity } from "./activity";
import type { QuantityChangeResult } from "./backup-storage-billing";
import type {
	BackupStorageSettings,
	BackupStorageStore,
} from "./backup-storage-store";

const log = createLogger("backup-storage");

/** Activity type of every change of a server's add-on GB. */
export const BACKUP_STORAGE_ACTIVITY = "server.backup_storage_changed";

/**
 * Saves a server's new add-on GB after their billing change (settings
 * document, then the mirror on the server record). When that fails the
 * billing change is reverted (charge refunded, units restored), the old GB
 * are written back and the error is passed on (Security B3: no money taken
 * without the GB).
 */
export async function saveQuantityOrRevert(input: {
	before: BackupStorageSettings;
	gb: number;
	result: QuantityChangeResult;
	serverId: string;
	store: BackupStorageStore;
	writeRecordGb: (serverId: string, gb: number) => Promise<void>;
}): Promise<void> {
	const { before, gb, result, serverId, store } = input;
	const quantityChanges =
		before.quantityChanges + (gb === before.extraGb ? 0 : 1);
	try {
		await store.update(serverId, {
			extraGb: gb,
			payWith: gb > 0 ? result.payWith : null,
			quantityChanges,
		});
		await input.writeRecordGb(serverId, gb);
	} catch (error) {
		await result.revert().catch((revertError) =>
			log.error("reverting a backup space change failed", {
				error: errorMessage(revertError),
				serverId,
			})
		);
		await store
			.update(serverId, {
				extraGb: before.extraGb,
				payWith: before.payWith,
				quantityChanges,
			})
			.catch(() => undefined);
		throw error;
	}
}

/**
 * The monthly credits renewal removed a subscription whose credits ran out
 * (after the grace days): the server's extra GB go back to 0 and the owner
 * gets an activity entry. Copies already offsite stay; new copies must fit
 * the plan's GB. Only backup space is paid with credits today; any other
 * add-on is logged so it is never silently kept.
 */
export async function removeUnpaidQuantity(input: {
	record: typeof logActivity;
	store: BackupStorageStore;
	subscription: CreditsSubscription;
	writeRecordGb: (serverId: string, gb: number) => Promise<void>;
}): Promise<void> {
	const { serverId, addonId, accountId } = input.subscription;
	if (addonId !== BACKUP_STORAGE_ADDON_ID || !serverId) {
		log.error("credits ran out for an add-on this service cannot remove", {
			accountId,
			addonId,
		});
		return;
	}
	const before = await input.store.get(serverId);
	if (before.payWith !== "credits" || before.extraGb === 0) {
		return;
	}
	await input.store.update(serverId, {
		extraGb: 0,
		payWith: null,
		quantityChanges: before.quantityChanges + 1,
	});
	await input.writeRecordGb(serverId, 0);
	await input.record({
		message: `Extra backup storage removed: the credits for its ${before.extraGb} GB ran out`,
		metadata: { fromGb: before.extraGb, reason: "credits_ran_out", toGb: 0 },
		serverId,
		type: BACKUP_STORAGE_ACTIVITY,
	});
}
