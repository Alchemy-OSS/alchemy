import { createLogger, errorMessage } from "../lib/logger";
import type { QuantityChangeResult } from "./backup-storage-billing";
import type {
	BackupStorageSettings,
	BackupStorageStore,
} from "./backup-storage-store";

const log = createLogger("backup-storage");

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
