import { chmod, lstat } from "node:fs/promises";
import { dirname } from "node:path";
import type { AgentConfigShape as AgentConfig } from "./config";
import { createLogger } from "./log";
import { isWithin } from "./paths";
import {
	growVolumeFilesystem,
	hardenVolumeMounts,
	VOLUME_MOUNT_PATH,
} from "./volume";

/** Start-up steps on the game data folder and its Volume, never fatal. */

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
 * Open the folder above the data dir ({@link openDataParent}), then v3 H2:
 * remount the Volume nosuid,nodev and bind the backups dir noexec.
 * Production (docker) VMs only; never fatal.
 */
export async function hardenDataVolume(config: AgentConfig): Promise<void> {
	await openDataParent(config).catch((error) =>
		log.warn("could not open the folder above the server files", error)
	);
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

/** Pass through a folder (x) for its group and others, no listing. */
const PASS_THROUGH = 0o011;

/**
 * Let the game's file owner pass through the folder that holds the data
 * dir. Node boot scripts made it root-only (700), so every file operation,
 * which runs as that owner (see owned.ts), was refused with "Permission
 * denied". Done at each start because a boot script runs only once per
 * machine. Others still cannot list the folder, and what lies beside the
 * data dir (backups, databases, agent state) keeps its own mode.
 * Production (docker) VMs only.
 */
export async function openDataParent(
	config: Pick<AgentConfig, "dataDir" | "runtime">
): Promise<void> {
	if (config.runtime !== "docker" || process.getuid?.() !== 0) {
		return;
	}
	const parent = dirname(config.dataDir);
	const stats = await lstat(parent);
	// biome-ignore lint/suspicious/noBitwiseOperators: file mode bits
	const mode = stats.mode & 0o7777;
	// biome-ignore lint/suspicious/noBitwiseOperators: file mode bits
	const open = mode | PASS_THROUGH;
	if (!stats.isDirectory() || stats.uid !== 0 || open === mode) {
		return;
	}
	await chmod(parent, open);
	log.info("opened the folder above the server files for their owner");
}
