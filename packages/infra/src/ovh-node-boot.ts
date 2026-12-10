import { shellQuote } from "./boot-shell";
import { nodeBaseUserData } from "./cloud-init";
import {
	type AgentBundleOptions,
	agentBundleSection,
	agentEnvFileSection,
	agentUnitSection,
	assertAgentBundle,
	NODE_DATA_ROOT,
} from "./node-agent-boot";
import {
	OVH_INBOUND_SCRIPT_PATH,
	type OvhInboundRule,
	ovhInboundSection,
} from "./ovh-inbound";

/**
 * Boot of a VM on OVHcloud Public Cloud: a Ryu node or a game server of
 * `PROVISIONER_DRIVER=ovh`. OVH bills an instance that is shut off, so a
 * stop deletes the instance and keeps its block storage volume (the
 * workload or game data and the agent state); a start creates a new
 * instance with new user data. Like on Hetzner (./hetzner-node-boot.ts)
 * the user data carries the agent's env, its token included: every
 * instance gets its own token and the previous one is dead with it.
 *
 * The script installs Docker, the egress policy and Bun (./cloud-init.ts
 * `nodeBaseUserData`), applies the inbound filter (./ovh-inbound.ts: OVH
 * has no network firewall), waits for the volume (attached once the
 * instance is active), formats it only when it is blank, mounts it on
 * {@link NODE_DATA_ROOT} (and in fstab), writes the root-only env file and
 * installs the agent (./node-agent-boot.ts). Containers cannot read the
 * user data from the metadata service: the egress policy drops link-local
 * destinations.
 */

/** The agent's state dir on the volume (survives the instance). */
export const OVH_NODE_STATE_DIR = `${NODE_DATA_ROOT}/state`;
/** How long the script waits for the volume (attached after the boot starts). */
const VOLUME_WAIT_SECONDS = 600;
/** An OVH (OpenStack) volume id. */
const VOLUME_ID = /^[A-Za-z0-9-]{8,64}$/;

/**
 * The device of an attached OVH volume: virtio disks are listed under
 * their serial, the first 20 characters of the volume id.
 */
export const ovhVolumeDevice = (volumeId: string): string =>
	`/dev/disk/by-id/virtio-${volumeId.slice(0, 20)}`;

export interface OvhNodeBootOptions extends AgentBundleOptions {
	/** The agent's env lines (./node-agent-boot.ts `nodeAgentEnv`). */
	agentEnv: string;
	/** What may reach the VM (everything else is dropped). */
	inbound: readonly OvhInboundRule[];
	/** The VM's volume (blank when it was just created). */
	volumeId: string;
}

const volumeSection = (volumeId: string): string => {
	const device = ovhVolumeDevice(volumeId);
	return `
# The VM's volume: its data and agent state outlive this instance.
for _ in $(seq 1 ${VOLUME_WAIT_SECONDS}); do [ -b ${device} ] && break; sleep 1; done
if [ ! -b ${device} ]; then
  log "the volume is not attached; the agent is not installed"
  exit 1
fi
# A new volume is blank: format it once, never again.
if ! blkid ${device} >/dev/null 2>&1; then
  mkfs.ext4 -q -L alchemy-data ${device} || { log "formatting the volume failed"; exit 1; }
fi
install -d -m 700 ${NODE_DATA_ROOT}
grep -q ${shellQuote(` ${NODE_DATA_ROOT} `)} /etc/fstab || echo ${shellQuote(`${device} ${NODE_DATA_ROOT} ext4 discard,nofail,defaults 0 2`)} >> /etc/fstab
if ! mountpoint -q ${NODE_DATA_ROOT} && ! mount ${NODE_DATA_ROOT}; then
  log "the volume did not mount; the agent is not installed"
  exit 1
fi
install -d -m 700 ${OVH_NODE_STATE_DIR}
`;
};

/** The first-boot script (user data) of one OVH instance. */
export function ovhNodeUserData(options: OvhNodeBootOptions): string {
	assertAgentBundle(options);
	if (!VOLUME_ID.test(options.volumeId)) {
		throw new Error("The volume id has an unexpected format");
	}
	return [
		nodeBaseUserData({ authorizedKeys: options.authorizedKeys }),
		ovhInboundSection(options.inbound),
		volumeSection(options.volumeId),
		agentBundleSection(options),
		agentEnvFileSection(options.agentEnv),
		agentUnitSection({
			cloud: "OVH",
			execStartPre: OVH_INBOUND_SCRIPT_PATH,
			requiresMountsFor: NODE_DATA_ROOT,
		}),
	].join("");
}
