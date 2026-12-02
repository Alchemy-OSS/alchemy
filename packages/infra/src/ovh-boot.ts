/**
 * First-boot user data of an OVH game VM. OVH VMs run the same first-boot
 * script as Hetzner VMs (`gameServerUserData`: Docker, egress policy, Bun,
 * tuning, image pre-pull) plus one OVH section. On Hetzner, Alchemy then
 * mounts the Volume and installs the agent over SSH; the control plane
 * never opens SSH to an OVH VM, so the VM does both itself:
 *
 * 1. waits for its data volume, formats it only when blank, mounts it at
 *    the agent's volume path (fstab `nofail`);
 * 2. downloads the agent bundle from the control plane
 *    (`GET {@link AGENT_BUNDLE_PATH}`, authenticated with the same agent
 *    token the tunnel uses, HTTPS only) and checks it against the SHA-256
 *    pinned in this script;
 * 3. runs it as a systemd unit with the agent env of {@link agentUnitEnvAt}.
 *
 * Free of Alchemy imports so the API server's OVH driver can render it.
 */

import { VOLUME_MOUNT_PATH } from "@alchemy/agent/volume";

import { agentUnitEnvAt } from "./agent-env";
import {
	type GameUserDataOptions,
	gameServerUserData,
	shellQuote,
} from "./cloud-init";

/** Control plane route that serves the agent bundle to OVH VMs. */
export const AGENT_BUNDLE_PATH = "/agent/v1/bundle";
/** Header carrying the server id next to the bearer token (as the tunnel). */
export const AGENT_SERVER_ID_HEADER = "X-Server-Id";
export const OVH_AGENT_DIR = "/opt/alchemy-agent";
export const OVH_AGENT_FILE = "agent.js";
export const OVH_AGENT_UNIT = "alchemy-agent.service";
/** The agent's default state dir, created root-only by `gameServerUserData`. */
export const OVH_AGENT_STATE_DIR = "/var/lib/alchemy-agent";
/** SFTP host key on the Volume, so it survives sleep and wake. */
export const OVH_SFTP_HOST_KEY_DIR = `${VOLUME_MOUNT_PATH}/.alchemy-agent`;
/** systemd stop timeout: the agent's graceful game stop takes up to ~60 s. */
const STOP_TIMEOUT_SEC = 120;
/** How long the script waits for the data volume (attached after boot). */
const VOLUME_WAIT_ROUNDS = 180;
const VOLUME_WAIT_SECONDS = 5;

const SERVER_ID = /^[a-f0-9]{24}$/;
const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const VOLUME_ID = /^[A-Za-z0-9-]{8,64}$/;
const SAFE_ENV_VALUE = /^[\x21-\x7e]+$/;

export interface OvhAgentBoot {
	/** SHA-256 (hex) of the bundle the control plane serves right now. */
	readonly bundleSha256: string;
	/** `https://` base URL of the control plane (`GS_CONTROL_PLANE_URL`). */
	readonly controlPlaneUrl: string;
	/** The game server's id (24 hex). */
	readonly serverId: string;
	/** Plain agent token of this deployment (only its hash is stored). */
	readonly token: string;
}

export interface OvhUserDataOptions {
	readonly agent: OvhAgentBoot;
	/**
	 * Shell section of the inbound filter (default drop, allow the game's
	 * ports), run right after the shared script and before the agent starts.
	 */
	readonly filterSection: string;
	/** The host options shared with Hetzner VMs (never a Floating IP). */
	readonly host: Omit<GameUserDataOptions, "floatingIpv4">;
	/** OVH id of the data volume the driver attaches after boot. */
	readonly volumeId: string;
}

/**
 * Block device of an attached OVH (OpenStack) volume: virtio disks are
 * listed under their serial, the first 20 characters of the volume id.
 */
export const ovhVolumeDevice = (volumeId: string): string =>
	`/dev/disk/by-id/virtio-${volumeId.slice(0, 20)}`;

const assertBootInputs = (options: OvhUserDataOptions): void => {
	const { agent } = options;
	if (!SERVER_ID.test(agent.serverId)) {
		throw new Error("OVH user data: the server id must be 24 hex characters");
	}
	if (!TOKEN.test(agent.token)) {
		throw new Error("OVH user data: the agent token has an unexpected format");
	}
	if (!SHA256.test(agent.bundleSha256)) {
		throw new Error("OVH user data: the bundle SHA-256 must be 64 hex characters");
	}
	if (!VOLUME_ID.test(options.volumeId)) {
		throw new Error("OVH user data: the volume id has an unexpected format");
	}
	const url = new URL(agent.controlPlaneUrl);
	if (url.protocol !== "https:") {
		throw new Error(
			"OVH user data: the control plane URL must be https (the agent bundle and token travel over it)"
		);
	}
};

/** The agent unit env (one `KEY=value` per line), checked to be heredoc-safe. */
const agentEnvFile = (agent: OvhAgentBoot): string => {
	const env: Record<string, string> = {
		...agentUnitEnvAt(
			{
				GS_AGENT_TOKEN: agent.token,
				GS_CONTROL_PLANE_URL: agent.controlPlaneUrl,
				GS_SERVER_ID: agent.serverId,
			},
			OVH_AGENT_STATE_DIR
		),
		AGENT_SFTP_HOST_KEY_DIR: OVH_SFTP_HOST_KEY_DIR,
	};
	return Object.entries(env)
		.map(([key, value]) => {
			if (!SAFE_ENV_VALUE.test(value)) {
				throw new Error(`OVH user data: ${key} has characters an env file cannot carry`);
			}
			return `${key}=${value}`;
		})
		.join("\n");
};

const volumeSection = (volumeId: string): string => `
# OVH: the data volume is attached after boot; format it only when blank.
OVH_DEVICE=${shellQuote(ovhVolumeDevice(volumeId))}
log "waiting for the data volume $OVH_DEVICE"
for _ in $(seq 1 ${VOLUME_WAIT_ROUNDS}); do
  [ -b "$OVH_DEVICE" ] && break
  sleep ${VOLUME_WAIT_SECONDS}
done
if [ ! -b "$OVH_DEVICE" ]; then
  log "the data volume never appeared; the agent is not started"
  exit 1
fi
if ! blkid "$OVH_DEVICE" >/dev/null 2>&1; then
  mkfs.ext4 -q -L gamevol "$OVH_DEVICE"
fi
install -d -m 755 ${VOLUME_MOUNT_PATH}
if ! grep -q " ${VOLUME_MOUNT_PATH} " /etc/fstab; then
  echo "$OVH_DEVICE ${VOLUME_MOUNT_PATH} ext4 defaults,nofail,discard 0 2" >> /etc/fstab
fi
mountpoint -q ${VOLUME_MOUNT_PATH} || mount ${VOLUME_MOUNT_PATH}
install -d -m 700 ${OVH_SFTP_HOST_KEY_DIR}
`;

const agentSection = (agent: OvhAgentBoot): string => {
	const bundleUrl = `${agent.controlPlaneUrl.replace(/\/+$/, "")}${AGENT_BUNDLE_PATH}`;
	const target = `${OVH_AGENT_DIR}/${OVH_AGENT_FILE}`;
	return `
# OVH: fetch the agent from the control plane (token header from a 0600
# file, never on the command line) and pin it to the expected SHA-256.
install -d -m 700 ${OVH_AGENT_DIR}
umask 077
cat > ${OVH_AGENT_DIR}/env <<'ALCHEMY_AGENT_ENV'
${agentEnvFile(agent)}
ALCHEMY_AGENT_ENV
cat > ${OVH_AGENT_DIR}/fetch-headers <<'ALCHEMY_AGENT_HEADERS'
Authorization: Bearer ${agent.token}
${AGENT_SERVER_ID_HEADER}: ${agent.serverId}
ALCHEMY_AGENT_HEADERS
retry curl -fsS --proto '=https' --tlsv1.2 -H @${OVH_AGENT_DIR}/fetch-headers \\
  -o ${target}.new ${shellQuote(bundleUrl)}
rm -f ${OVH_AGENT_DIR}/fetch-headers
if ! echo "${agent.bundleSha256}  ${target}.new" | sha256sum -c - >/dev/null; then
  log "the agent bundle does not match its pinned SHA-256; the agent is not started"
  rm -f ${target}.new
  exit 1
fi
mv -f ${target}.new ${target}
umask 022
cat > /etc/systemd/system/${OVH_AGENT_UNIT} <<'ALCHEMY_AGENT_UNIT'
[Unit]
Description=Alchemy game agent
After=network-online.target docker.service
Wants=network-online.target
RequiresMountsFor=${VOLUME_MOUNT_PATH}

[Service]
EnvironmentFile=${OVH_AGENT_DIR}/env
ExecStart=/usr/local/bin/bun ${target}
Restart=always
RestartSec=5
TimeoutStopSec=${STOP_TIMEOUT_SEC}

[Install]
WantedBy=multi-user.target
ALCHEMY_AGENT_UNIT
systemctl daemon-reload
systemctl enable --now ${OVH_AGENT_UNIT}
log "agent started"
`;
};

/** The full first-boot script of an OVH game VM. */
export const ovhGameServerUserData = (options: OvhUserDataOptions): string => {
	assertBootInputs(options);
	return [
		gameServerUserData(options.host),
		options.filterSection,
		volumeSection(options.volumeId),
		agentSection(options.agent),
	].join("");
};
