import { VOLUME_MOUNT_PATH } from "@alchemy/agent/volume";
import type { GameServerStackEnv } from "@alchemy/shared/api";

/**
 * Env of the game agent unit, for both providers: the Hetzner stack writes
 * it to `/opt/<unit>/env` over SSH, OVH VMs get it in their first-boot
 * script. A change restarts the agent, so network-only knobs must never
 * reach it. Free of Alchemy imports so the API server can use it.
 */
export const agentUnitEnvAt = (
	env: Pick<
		GameServerStackEnv,
		"GS_AGENT_TOKEN" | "GS_CONTROL_PLANE_URL" | "GS_SERVER_ID"
	>,
	stateDir: string
): Record<string, string> => ({
	AGENT_BACKUP_DIR: `${VOLUME_MOUNT_PATH}/backups`,
	AGENT_CONTROL_PLANE_URL: env.GS_CONTROL_PLANE_URL,
	AGENT_DATA_DIR: `${VOLUME_MOUNT_PATH}/data`,
	AGENT_LOG_LEVEL: "info",
	// v3 H5: refuse digest-less images and never fall back to a
	// cached mutable tag. Every catalog image is digest-pinned.
	AGENT_REQUIRE_IMAGE_DIGEST: "true",
	AGENT_RUNTIME: "docker",
	AGENT_SERVER_ID: env.GS_SERVER_ID,
	// Per-VM state on the root disk; files that must survive VM
	// replacement (the SFTP host key) are kept on the Volume.
	AGENT_STATE_DIR: stateDir,
	AGENT_TOKEN: env.GS_AGENT_TOKEN,
});
