import type { AgentConfigShape as AgentConfig } from "./config";
import { createLogger } from "./log";
import { isWithin } from "./paths";
import {
	growVolumeFilesystem,
	hardenVolumeMounts,
	VOLUME_MOUNT_PATH,
} from "./volume";

/** Start-up steps on the game data Volume. Both are never fatal. */

const log = createLogger("agent");

/**
 * After a plan change grew the Volume (F6), grow its filesystem online.
 * Production (docker) VMs only; never fatal.
 */
export async function growDataVolume(config: AgentConfig): Promise<void> {
	if (
		config.runtime !== "docker" ||
		!isWithin(config.dataDir, VOLUME_MOUNT_PATH)
	) {
		return;
	}
	const result = await growVolumeFilesystem();
	if (result.grown) {
		log.info("grew the data volume filesystem", {
			fromBytes: result.fromBytes,
			toBytes: result.toBytes,
		});
	} else {
		log.debug("data volume filesystem not grown", { reason: result.reason });
	}
}

/**
 * v3 H2: remount the Volume nosuid,nodev and bind the backups dir noexec.
 * Production (docker) VMs only; never fatal.
 */
export async function hardenDataVolume(config: AgentConfig): Promise<void> {
	if (
		config.runtime !== "docker" ||
		!isWithin(config.dataDir, VOLUME_MOUNT_PATH)
	) {
		return;
	}
	const result = await hardenVolumeMounts({ backupDir: config.backupDir });
	if (result.actions.length > 0) {
		log.info("hardened the data volume mounts", { actions: result.actions });
	}
	if (result.errors.length > 0) {
		log.warn("could not fully harden the data volume mounts", {
			errors: result.errors,
		});
	}
}
