import { scriptPreamble } from "./boot-shell";
import { type GameUserDataOptions, nodeBaseUserData } from "./cloud-init";
import {
	type AgentBundleOptions,
	agentBundleSection,
	agentEnvFileSection,
	agentRestartGuardSection,
	agentUnitSection,
	assertAgentBundle,
	NODE_AGENT_UNIT,
	NODE_DATA_ROOT,
} from "./node-agent-boot";
import {
	OVH_INBOUND_SCRIPT_PATH,
	type OvhInboundRule,
	ovhInboundSection,
} from "./ovh-inbound";

/**
 * Install of a paid game server on an OVH VPS (issue #116). A VPS takes no
 * first-boot user data, so the API runs these scripts over SSH
 * (./ssh-run.ts) after the VPS is rebuilt with its key: the install once,
 * then at every later start a refresh that writes the job's new token and
 * restarts the agent. Like the OVH Public Cloud boot (./ovh-node-boot.ts)
 * the VPS filters its own inbound traffic; its data lives on the VPS's
 * additional disk when it has one, else on the system disk.
 */

/** The agent's state dir. */
export const OVH_VPS_STATE_DIR = `${NODE_DATA_ROOT}/state`;
/** The filesystem label of the data disk. */
export const OVH_VPS_DATA_LABEL = "alchemy-data";

const DATA_DISK_SECTION = `
# The additional disk (blank once, then labelled) holds the data, else the system disk.
data_disk="$(blkid -L ${OVH_VPS_DATA_LABEL} 2>/dev/null || true)"
if [ -z "$data_disk" ]; then
  root_disk="$(lsblk -no PKNAME "$(findmnt -no SOURCE /)" 2>/dev/null | head -n1)"
  for disk in $(lsblk -dnpo NAME,TYPE | awk '$2 == "disk" { print $1 }'); do
    [ "$(basename "$disk")" = "$root_disk" ] && continue
    [ -n "$(lsblk -no FSTYPE "$disk" | tr -d '[:space:]')" ] && continue
    [ "$(lsblk -no NAME "$disk" | wc -l)" -gt 1 ] && continue
    mkfs.ext4 -q -L ${OVH_VPS_DATA_LABEL} "$disk" && data_disk="$disk"
    break
  done
fi
install -d -m 700 ${NODE_DATA_ROOT}
if [ -n "$data_disk" ]; then
  grep -q 'LABEL=${OVH_VPS_DATA_LABEL} ' /etc/fstab || echo 'LABEL=${OVH_VPS_DATA_LABEL} ${NODE_DATA_ROOT} ext4 discard,nofail,defaults 0 2' >> /etc/fstab
  if ! mountpoint -q ${NODE_DATA_ROOT} && ! mount ${NODE_DATA_ROOT}; then
    log "the data disk did not mount; the agent is not installed"
    exit 1
  fi
fi
install -d -m 700 ${OVH_VPS_STATE_DIR}
`;

export interface OvhVpsInstallOptions
	extends AgentBundleOptions,
		Pick<GameUserDataOptions, "allowSmtp"> {
	/** The agent's env lines (./node-agent-boot.ts `nodeAgentEnv`). */
	agentEnv: string;
	/** What may reach the VPS (SSH of the API included); the rest is dropped. */
	inbound: readonly OvhInboundRule[];
}

/** The first install on a freshly rebuilt VPS. */
export function ovhVpsInstallScript(options: OvhVpsInstallOptions): string {
	assertAgentBundle(options);
	return [
		nodeBaseUserData(options),
		ovhInboundSection(options.inbound),
		DATA_DISK_SECTION,
		agentBundleSection(options),
		agentEnvFileSection(options.agentEnv),
		agentUnitSection({
			cloud: "OVH VPS",
			execStartPre: OVH_INBOUND_SCRIPT_PATH,
		}),
	].join("");
}

/** A later start: the current agent bundle and this job's token, then a restart. */
export function ovhVpsRefreshScript(
	options: AgentBundleOptions & { agentEnv: string }
): string {
	assertAgentBundle(options);
	return [
		scriptPreamble("agent refresh"),
		agentRestartGuardSection(),
		agentBundleSection(options),
		agentEnvFileSection(options.agentEnv),
		`systemctl restart ${NODE_AGENT_UNIT}\nlog "agent refreshed"\n`,
	].join("");
}
