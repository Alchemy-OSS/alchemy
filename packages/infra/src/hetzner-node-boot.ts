import { shellQuote } from "./boot-shell";
import { nodeBaseUserData } from "./cloud-init";
import {
	type AgentBundleOptions,
	agentBundleSection,
	agentUnitSection,
	assertAgentBundle,
	NODE_AGENT_ENV_FILE,
	NODE_DATA_ROOT,
} from "./node-agent-boot";

/**
 * Boot of a Ryu node on Hetzner. Hetzner bills a server that is powered
 * off, so a node's stop deletes its server and keeps its Volume (the
 * workload data and the agent state) and its Primary IP; a start creates
 * a new server from the image with new `user_data`. That makes `user_data`
 * the place for the agent's env, its token included: every server gets
 * its own token and the previous one is dead with the previous server.
 *
 * The script installs Docker, the egress policy and Bun (the game VM steps,
 * ./cloud-init.ts `nodeBaseUserData`), mounts the node's Volume on
 * {@link NODE_DATA_ROOT} (and in fstab, so a reboot mounts it again before
 * the agent starts), writes the root-only env file and installs the agent
 * (./node-agent-boot.ts). Containers cannot read `user_data` from the
 * metadata service: the egress policy drops link-local destinations.
 */

/** The agent's state dir on the Volume (the workload state and its egress meter). */
export const HETZNER_NODE_STATE_DIR = `${NODE_DATA_ROOT}/state`;
/** How long the script waits for the Volume's device after boot. */
const VOLUME_WAIT_SECONDS = 120;

/** The device of a Hetzner Volume on its server. */
export const hetznerVolumeDevice = (volumeId: number): string =>
	`/dev/disk/by-id/scsi-0HC_Volume_${volumeId}`;

export interface HetznerNodeBootOptions extends AgentBundleOptions {
	/** The agent's env lines (./node-agent-boot.ts `nodeAgentEnv`). */
	agentEnv: string;
	/** The node's Volume (formatted ext4 when it was created). */
	volumeId: number;
}

const volumeSection = (volumeId: number): string => {
	const device = hetznerVolumeDevice(volumeId);
	return `
# The node's Volume: its data and agent state outlive this server.
for _ in $(seq 1 ${VOLUME_WAIT_SECONDS}); do [ -b ${device} ] && break; sleep 1; done
if [ ! -b ${device} ]; then
  log "the node's Volume is not attached; the agent is not installed"
  exit 1
fi
install -d -m 700 ${NODE_DATA_ROOT}
grep -q ${shellQuote(` ${NODE_DATA_ROOT} `)} /etc/fstab || echo ${shellQuote(`${device} ${NODE_DATA_ROOT} ext4 discard,nofail,defaults 0 2`)} >> /etc/fstab
if ! mountpoint -q ${NODE_DATA_ROOT} && ! mount ${NODE_DATA_ROOT}; then
  log "the node's Volume did not mount; the agent is not installed"
  exit 1
fi
install -d -m 700 ${HETZNER_NODE_STATE_DIR}
`;
};

const envSection = (agentEnv: string): string => `
install -d -m 700 "$(dirname ${NODE_AGENT_ENV_FILE})"
( umask 077; cat > ${NODE_AGENT_ENV_FILE} <<'ALCHEMYAGENTENV'
${agentEnv}ALCHEMYAGENTENV
)
`;

/** The first-boot script (`user_data`) of one server of a Hetzner node. */
export function hetznerNodeUserData(options: HetznerNodeBootOptions): string {
	assertAgentBundle(options);
	if (!Number.isSafeInteger(options.volumeId) || options.volumeId <= 0) {
		throw new Error("The node's Volume id must be a positive integer");
	}
	if (!options.agentEnv.includes("AGENT_TOKEN=")) {
		throw new Error("The agent env has no token");
	}
	if (options.agentEnv.includes("ALCHEMYAGENTENV")) {
		throw new Error("The agent env must not contain the heredoc marker");
	}
	return [
		nodeBaseUserData({ authorizedKeys: options.authorizedKeys }),
		volumeSection(options.volumeId),
		agentBundleSection(options),
		envSection(options.agentEnv),
		agentUnitSection({ cloud: "Hetzner", requiresMountsFor: NODE_DATA_ROOT }),
	].join("");
}
