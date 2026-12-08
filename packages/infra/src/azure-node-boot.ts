import { shellQuote } from "./boot-shell";
import { nodeBaseUserData } from "./cloud-init";

/**
 * Boot of an Azure node VM (a game server or a Ryu node): cloud-init
 * `customData` installs Docker, the container egress policy and Bun (the
 * game VM steps, ./cloud-init.ts `nodeBaseUserData`), downloads the agent
 * bundle checked against its pinned sha256, and installs the agent unit.
 *
 * The agent's settings, its token included, are NOT in `customData`
 * (which only runs once and cannot change): they are the VM's `userData`,
 * which the control plane replaces before each start with a fresh token.
 * The unit's `ExecStartPre` reads it from the instance metadata service at
 * every start, keeps only well-formed `AGENT_*` lines and writes the root
 * only env file. Containers cannot reach the metadata service: the egress
 * policy drops link-local destinations.
 */

/** Where the agent bundle and its unit live on a node. */
export const AZURE_AGENT_DIR = "/opt/alchemy-agent";
export const AZURE_AGENT_UNIT = "alchemy-agent.service";
/** Root-only env file written from the VM's userData before each start. */
export const AZURE_AGENT_ENV_FILE = "/etc/alchemy-agent/env";
export const AZURE_AGENT_ENV_SCRIPT = "/usr/local/sbin/alchemy-node-env";
/** Game data and backups of a node (its OS disk; Azure nodes have no Volume). */
export const AZURE_NODE_DATA_ROOT = "/var/lib/alchemy-node";
/** Instance metadata: the VM's userData, base64. */
export const AZURE_USER_DATA_URL =
	"http://169.254.169.254/metadata/instance/compute/userData?api-version=2021-01-01&format=text";

/** One `AGENT_*` line of the env file: no quotes, spaces or shell syntax. */
const ENV_LINE = /^AGENT_[A-Z0-9_]{1,40}=[A-Za-z0-9._:/@+=-]{0,512}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

export interface AzureAgentEnvInput {
	controlPlaneUrl: string;
	/** Id the agent dials as (`x-server-id`): the game server or the node. */
	nodeId: string;
	/**
	 * `node`: the agent of a Ryu node (runs the node's workload, apps/agent
	 * src/node); absent or `game`: a game server's agent.
	 */
	role?: "game" | "node";
	/** Plain agent token of this start (only its sha256 is stored). */
	token: string;
}

/** The agent's environment on a node, as `KEY=value` lines (the VM's userData). */
export function azureAgentEnv(input: AzureAgentEnvInput): string {
	const lines = [
		`AGENT_BACKUP_DIR=${AZURE_NODE_DATA_ROOT}/backups`,
		`AGENT_CONTROL_PLANE_URL=${input.controlPlaneUrl}`,
		`AGENT_DATA_DIR=${AZURE_NODE_DATA_ROOT}/data`,
		"AGENT_LOG_LEVEL=info",
		// Not a Hetzner VM: no Hetzner metadata lookup.
		"AGENT_METADATA_URL=",
		"AGENT_REQUIRE_IMAGE_DIGEST=true",
		`AGENT_ROLE=${input.role ?? "game"}`,
		"AGENT_RUNTIME=docker",
		`AGENT_SERVER_ID=${input.nodeId}`,
		// AGENT_STATE_DIR: the agent's default (/var/lib/alchemy-agent, made by the boot script).
		`AGENT_TOKEN=${input.token}`,
	];
	for (const line of lines) {
		if (!ENV_LINE.test(line)) {
			throw new Error(
				`Refusing an agent env line with unexpected characters (${line.split("=")[0]})`
			);
		}
	}
	return `${lines.join("\n")}\n`;
}

/** The env script the unit runs before each start (see the module comment). */
const envScript = (): string => `#!/bin/bash
# Writes ${AZURE_AGENT_ENV_FILE} from the VM's userData (AGENT_* lines only).
set -euo pipefail
TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT
curl -fsS --noproxy '*' --retry 10 --retry-delay 3 -H Metadata:true \\
  ${shellQuote(AZURE_USER_DATA_URL)} | base64 -d > "$TMP"
install -d -m 700 "$(dirname ${AZURE_AGENT_ENV_FILE})"
grep -E '${ENV_LINE.source}' "$TMP" > ${AZURE_AGENT_ENV_FILE}.new || true
if ! grep -q '^AGENT_TOKEN=.' ${AZURE_AGENT_ENV_FILE}.new; then
  echo "alchemy-node-env: userData has no agent token" >&2
  rm -f ${AZURE_AGENT_ENV_FILE}.new
  exit 1
fi
chmod 600 ${AZURE_AGENT_ENV_FILE}.new
mv -f ${AZURE_AGENT_ENV_FILE}.new ${AZURE_AGENT_ENV_FILE}
`;

const agentUnit = (): string => `[Unit]
Description=Alchemy agent (Azure node)
Wants=network-online.target
After=network-online.target docker.service alchemy-egress.service

[Service]
ExecStartPre=${AZURE_AGENT_ENV_SCRIPT}
EnvironmentFile=${AZURE_AGENT_ENV_FILE}
ExecStart=/usr/local/bin/bun ${AZURE_AGENT_DIR}/agent.js
Restart=always
RestartSec=5
TimeoutStopSec=120

[Install]
WantedBy=multi-user.target
`;

export interface AzureNodeBootOptions {
	/** sha256 (hex) of the bundle at `agentBundleUrl`. */
	agentBundleSha256: string;
	/** HTTPS URL of the agent Bun bundle (`agent.js`). */
	agentBundleUrl: string;
	/** Operator break-glass keys (GS_SSH_KEYS) for root. */
	authorizedKeys?: readonly string[];
}

/** The node's first-boot script (Azure `customData`). */
export function azureNodeCustomData(options: AzureNodeBootOptions): string {
	if (!options.agentBundleUrl.startsWith("https://")) {
		throw new Error("The agent bundle URL must be https://");
	}
	if (!SHA256_HEX.test(options.agentBundleSha256)) {
		throw new Error("The agent bundle sha256 must be 64 hex digits");
	}
	const agentSection = `
# Alchemy agent: the bundle (sha256 checked), the env script and the unit.
install -d -m 755 ${AZURE_AGENT_DIR}
install -d -m 700 ${AZURE_NODE_DATA_ROOT} ${AZURE_NODE_DATA_ROOT}/data ${AZURE_NODE_DATA_ROOT}/backups
# The script runs without -e: a failed download or checksum stops it here.
if ! retry curl -fsSL --proto '=https' --tlsv1.2 -o ${AZURE_AGENT_DIR}/agent.js.new ${shellQuote(options.agentBundleUrl)}; then
  log "agent bundle download failed; the agent is not installed"
  exit 1
fi
if ! echo ${shellQuote(`${options.agentBundleSha256}  ${AZURE_AGENT_DIR}/agent.js.new`)} | sha256sum -c - >/dev/null; then
  log "agent bundle sha256 mismatch; the agent is not installed"
  rm -f ${AZURE_AGENT_DIR}/agent.js.new
  exit 1
fi
mv -f ${AZURE_AGENT_DIR}/agent.js.new ${AZURE_AGENT_DIR}/agent.js
cat > ${AZURE_AGENT_ENV_SCRIPT} <<'ALCHEMYNODEENV'
${envScript()}ALCHEMYNODEENV
chmod 755 ${AZURE_AGENT_ENV_SCRIPT}
cat > /etc/systemd/system/${AZURE_AGENT_UNIT} <<'ALCHEMYAGENTUNIT'
${agentUnit()}ALCHEMYAGENTUNIT
systemctl daemon-reload
systemctl enable --now ${AZURE_AGENT_UNIT}
log "first-boot setup finished"
`;
	return `${nodeBaseUserData({ authorizedKeys: options.authorizedKeys })}${agentSection}`;
}
