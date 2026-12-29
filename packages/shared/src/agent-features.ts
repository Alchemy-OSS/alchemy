/**
 * Feature negotiation of the agent tunnel: what an agent advertises in
 * `hello.features` and what the control plane sends in
 * `welcome.controlFeatures` (see `./protocol`).
 */

/**
 * Optional capabilities an agent advertises in `hello.features` (agents
 * older than v2 send none). The control plane must not call an RPC whose
 * feature is missing; it answers 409 `agent_outdated` instead and the
 * next redeploy updates the agent.
 */
export const AGENT_FEATURES = [
	/** `players.list` RPC + `players` events. */
	"players",
	/** `fs.extract` pre-scans archives (zip-bomb guard). */
	"extract-guard",
	/** `fs.uploadBegin { streaming: true }` + `fs.uploadEnd { size }`. */
	"streaming-upload",
	/**
	 * v3 H9: `disk` events on threshold crossings, statfs-based disk stats,
	 * `backup.create { scheduleId }`, the backup free-space pre-check and
	 * `disk_full` refusals. The control plane only expects `disk` events
	 * (and backup rotation by `scheduleId`) from agents advertising it.
	 */
	"disk-events",
	/** v3 H3: every file-manager / players-list read runs as the game uid. */
	"owned-reads",
	/**
	 * v3 H2: the agent applies `GameRuntimeConfig.container` (cap-drop,
	 * no-new-privileges, pids/ulimits, tmpfs, `alchemy` network) and binds
	 * non-public ports to 127.0.0.1.
	 */
	"hardened-runtime",
	/**
	 * v4 F2: `backup.upload` (PUT a local backup to presigned S3 multipart
	 * part URLs) and `backup.fetch` (download a remote backup into the local
	 * backups dir so `backup.restore` can unpack it).
	 */
	"offsite-backups",
	/** v4 F8: `world.list` / `world.activate` / `world.reset` / `world.import`. */
	"worlds",
	/**
	 * v4 F9: the agent runs the SFTP server on `GameRuntimeConfig.sftp.port`
	 * (default SFTP_PORT 2022) when `sftp.enabled`, authenticates through the
	 * `sftp.auth` agent request and answers `sftp.status` / `sftp.revoke`.
	 */
	"sftp",
	/**
	 * v4 F4: the agent reports host health (`hello.egress`, `health` events
	 * on change): whether the alchemy-egress rules are installed and the
	 * SFTP listener state.
	 */
	"agent-health",
	/**
	 * v4: the agent may send `request` frames (agent -> control RPC, see
	 * {@link AgentRequestMethods}). It only does so when the control plane
	 * listed "agent-requests" in `welcome.controlFeatures`.
	 */
	"agent-requests",
	/**
	 * v6 M1: `host.prepareShutdown` / `host.cancelShutdown`. The control
	 * plane calls `host.prepareShutdown` before it deletes the VM
	 * (hibernate, destroy, plan change, full redeploy) so the game stops
	 * gracefully and the Volume is synced and unmounted cleanly.
	 */
	"prepare-shutdown",
	/**
	 * v7 P1: on the transition to `crashed`, the `state` event carries
	 * `crashReport` (the newest Minecraft `crash-reports/crash-*.txt` or JVM
	 * `hs_err_pid*.log` modified within CRASH_REPORT_MAX_AGE_MS, read as the
	 * game uid, at most CRASH_REPORT_MAX_BYTES). See `@alchemy/shared/crashes`.
	 */
	"crash-report",
	/** v7 P7: `fs.search` (name and content search, see `@alchemy/shared/file-search`). */
	"fs-search",
	/**
	 * More games: the agent applies `GameRuntimeConfig.stopTimeoutSeconds`
	 * (`docker run --stop-timeout` and its own wait after SIGTERM).
	 */
	"stop-timeout",
	/**
	 * More games: the agent applies `GameRuntimeConfig.extraMounts` (checks
	 * each source again, refuses symlinks, creates the directory with the
	 * game's file owner and adds the `--volume`).
	 */
	"extra-mounts",
	/**
	 * `backup.getExclude` / `backup.setExclude`: the agent keeps a per-server
	 * list of what backups leave out and applies it to every `backup.create`;
	 * restores keep the current files it leaves out. See
	 * `@alchemy/shared/backup-exclude`.
	 */
	"backup-exclude",
	/** Parity gap 5: `backup.changes` (see `@alchemy/shared/backup-changes`). */
	"backup-changes",
	/**
	 * Hung server detection: the agent applies `GameRuntimeConfig.unresponsive`
	 * and sends `unresponsive` events (see `@alchemy/shared/unresponsive`).
	 */
	"hung-detect",
	/**
	 * Databases add-on: `database.*` RPCs (see `@alchemy/shared/databases`).
	 * The agent runs MySQL (MariaDB), PostgreSQL or Redis beside the game and
	 * dumps every database before a backup.
	 */
	"databases",
	/**
	 * `players.list` answers for the `generic` games with an A2S query
	 * (Rust, Valheim, Project Zomboid). Older agents answer them with the
	 * unsupported snapshot, so the control plane asks for a redeploy instead.
	 */
	"players-a2s",
	/**
	 * Custom server images: the agent checks an image of a customer again
	 * (registry, digest, size, platform, disk space) and runs it as the
	 * config's `fileOwner`, with a read-only system and no capability. The
	 * control plane never sends such a config to an agent without it. See
	 * `@alchemy/shared/custom-image`.
	 */
	"custom-image",
] as const;
export type AgentFeature = (typeof AGENT_FEATURES)[number];

/**
 * Capabilities of the control plane, sent in `welcome.controlFeatures`
 * (v4). Absent on pre-v4 control planes: agents must then not send
 * `request` frames (an old control plane closes the tunnel on an unknown
 * frame type).
 */
export const CONTROL_FEATURES = [
	/** The control plane answers agent `request` frames with `response` frames. */
	"agent-requests",
] as const;
export type ControlFeature = (typeof CONTROL_FEATURES)[number];

/** Whether a `welcome.controlFeatures` list (absent before v4) includes `feature`. */
export function hasControlFeature(
	features: readonly string[] | null | undefined,
	feature: ControlFeature
): boolean {
	return features?.includes(feature) ?? false;
}

/** Whether a `hello.features` list (absent on pre-v2 agents) includes `feature`. */
export function hasAgentFeature(
	features: readonly string[] | null | undefined,
	feature: AgentFeature
): boolean {
	return features?.includes(feature) ?? false;
}
