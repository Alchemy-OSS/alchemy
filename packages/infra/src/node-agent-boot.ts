import { shellQuote } from "./boot-shell";

/**
 * The parts of a node VM's first boot that every cloud shares (Azure:
 * ./azure-node-boot.ts, Hetzner: ./hetzner-node-boot.ts, OVH:
 * ./ovh-node-boot.ts): the agent's env lines, the download of the agent
 * bundle checked against its pinned sha256, and the agent's systemd unit.
 * Each cloud adds how the env file gets onto the VM and where the node's
 * data lives.
 */

/** Where the agent bundle and its unit live on a node. */
export const NODE_AGENT_DIR = "/opt/alchemy-agent";
export const NODE_AGENT_UNIT = "alchemy-agent.service";
/** Root-only env file of the agent (its token included). */
export const NODE_AGENT_ENV_FILE = "/etc/alchemy-agent/env";
/** Game data, backups and (on Hetzner) the agent state of a node. */
export const NODE_DATA_ROOT = "/var/lib/alchemy-node";

/** One `AGENT_*` line of the env file: no quotes, spaces or shell syntax. */
export const AGENT_ENV_LINE =
	/^AGENT_[A-Z0-9_]{1,40}=[A-Za-z0-9._:/@+=-]{0,512}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

export interface NodeAgentEnvInput {
	controlPlaneUrl: string;
	/** Id the agent dials as (`x-server-id`): the game server or the node. */
	nodeId: string;
	/**
	 * `node`: the agent of a Ryu node (runs the node's workload, apps/agent
	 * src/node); absent or `game`: a game server's agent.
	 */
	role?: "game" | "node";
	/**
	 * The agent's state dir; absent: the agent's default on the OS disk
	 * (/var/lib/alchemy-agent). A Hetzner node keeps it on its Volume.
	 */
	stateDir?: string;
	/** Plain agent token of this start (only its sha256 is stored). */
	token: string;
}

/** The agent's environment on a node, as `KEY=value` lines. */
export function nodeAgentEnv(input: NodeAgentEnvInput): string {
	const lines = [
		`AGENT_BACKUP_DIR=${NODE_DATA_ROOT}/backups`,
		`AGENT_CONTROL_PLANE_URL=${input.controlPlaneUrl}`,
		`AGENT_DATA_DIR=${NODE_DATA_ROOT}/data`,
		"AGENT_LOG_LEVEL=info",
		// Not a game VM of the Hetzner driver: no Hetzner metadata lookup.
		"AGENT_METADATA_URL=",
		"AGENT_REQUIRE_IMAGE_DIGEST=true",
		`AGENT_ROLE=${input.role ?? "game"}`,
		"AGENT_RUNTIME=docker",
		`AGENT_SERVER_ID=${input.nodeId}`,
		...(input.stateDir ? [`AGENT_STATE_DIR=${input.stateDir}`] : []),
		`AGENT_TOKEN=${input.token}`,
	];
	for (const line of lines) {
		if (!AGENT_ENV_LINE.test(line)) {
			throw new Error(
				`Refusing an agent env line with unexpected characters (${line.split("=")[0]})`
			);
		}
	}
	return `${lines.join("\n")}\n`;
}

/**
 * Shell lines that write the agent's env (its token included) to the
 * root-only {@link NODE_AGENT_ENV_FILE}, for clouds whose first-boot
 * script carries the env (Hetzner and OVH: each server boots with its own
 * token). Throws when the env has no token or contains the heredoc marker.
 */
export function agentEnvFileSection(agentEnv: string): string {
	if (!agentEnv.includes("AGENT_TOKEN=")) {
		throw new Error("The agent env has no token");
	}
	if (agentEnv.includes("ALCHEMYAGENTENV")) {
		throw new Error("The agent env must not contain the heredoc marker");
	}
	return `
install -d -m 700 "$(dirname ${NODE_AGENT_ENV_FILE})"
( umask 077; cat > ${NODE_AGENT_ENV_FILE} <<'ALCHEMYAGENTENV'
${agentEnv}ALCHEMYAGENTENV
)
`;
}

export interface AgentBundleOptions {
	/** sha256 (hex) of the bundle at `agentBundleUrl`. */
	agentBundleSha256: string;
	/** HTTPS URL of the agent Bun bundle (`agent.js`). */
	agentBundleUrl: string;
	/** Operator break-glass keys (GS_SSH_KEYS) for root. */
	authorizedKeys?: readonly string[];
}

/** Throws unless the bundle URL is https and its hash is 64 hex digits. */
export function assertAgentBundle(options: AgentBundleOptions): void {
	if (!options.agentBundleUrl.startsWith("https://")) {
		throw new Error("The agent bundle URL must be https://");
	}
	if (!SHA256_HEX.test(options.agentBundleSha256)) {
		throw new Error("The agent bundle sha256 must be 64 hex digits");
	}
}

/**
 * Shell lines that download the agent bundle and check its sha256; a failed
 * download or a wrong hash stops the script (it runs without -e).
 */
export const agentBundleSection = (options: AgentBundleOptions): string => `
# Alchemy agent: the bundle (sha256 checked), its env and the unit.
install -d -m 755 ${NODE_AGENT_DIR}
# 711: the agent runs file operations as the game's own user, which must
# pass through this folder to reach data. It cannot list it.
install -d -m 711 ${NODE_DATA_ROOT}
install -d -m 700 ${NODE_DATA_ROOT}/data ${NODE_DATA_ROOT}/backups
# The script runs without -e: a failed download or checksum stops it here.
if ! retry curl -fsSL --proto '=https' --tlsv1.2 -o ${NODE_AGENT_DIR}/agent.js.new ${shellQuote(options.agentBundleUrl)}; then
  log "agent bundle download failed; the agent is not installed"
  exit 1
fi
if ! echo ${shellQuote(`${options.agentBundleSha256}  ${NODE_AGENT_DIR}/agent.js.new`)} | sha256sum -c - >/dev/null; then
  log "agent bundle sha256 mismatch; the agent is not installed"
  rm -f ${NODE_AGENT_DIR}/agent.js.new
  exit 1
fi
mv -f ${NODE_AGENT_DIR}/agent.js.new ${NODE_AGENT_DIR}/agent.js
`;

export interface AgentUnitOptions {
	/** Which node the unit runs on (its Description). */
	cloud: string;
	/**
	 * `true` when `execStartPre` writes the env file (Azure: from userData).
	 * systemd loads EnvironmentFile before it spawns ExecStartPre too, so a
	 * strict file fails the first boot ("Failed to load environment files")
	 * and the unit restarts forever. The "-" form lets the pre step run;
	 * systemd reads the file again for ExecStart, after the pre step wrote it.
	 */
	envFileFromPre?: boolean;
	/** Runs before each start (Azure: writes the env file from userData). */
	execStartPre?: string;
	/** A mount the agent must not start without (Hetzner: the Volume). */
	requiresMountsFor?: string;
}

/** The agent's systemd unit. */
export const agentUnit = (options: AgentUnitOptions): string => {
	const requires = options.requiresMountsFor
		? `RequiresMountsFor=${options.requiresMountsFor}\n`
		: "";
	const pre = options.execStartPre
		? `ExecStartPre=${options.execStartPre}\n`
		: "";
	const envFile = options.envFileFromPre
		? `-${NODE_AGENT_ENV_FILE}`
		: NODE_AGENT_ENV_FILE;
	return `[Unit]
Description=Alchemy agent (${options.cloud} node)
Wants=network-online.target
After=network-online.target docker.service alchemy-egress.service
${requires}
[Service]
${pre}EnvironmentFile=${envFile}
ExecStart=/usr/local/bin/bun ${NODE_AGENT_DIR}/agent.js
Restart=always
RestartSec=5
TimeoutStopSec=120

[Install]
WantedBy=multi-user.target
`;
};

/** Where {@link agentRestartGuardSection} writes needrestart's setting. */
export const NEEDRESTART_CONF_DIR = "/etc/needrestart/conf.d";

/**
 * Keeps Ubuntu's daily unattended upgrade from restarting the agent: after
 * a library update needrestart restarts every service that uses it, and a
 * restart of the agent stops the game and breaks off a running backup
 * (issue #123). The agent loads the new library at the VM's next start.
 */
export const agentRestartGuardSection = (): string => `
install -d -m 755 ${NEEDRESTART_CONF_DIR}
cat > ${NEEDRESTART_CONF_DIR}/alchemy.conf <<'ALCHEMYNEEDRESTART'
# Written by Alchemy: a restart of the agent stops the game.
$nrconf{override_rc}->{qr(^alchemy-agent)} = 0;
ALCHEMYNEEDRESTART
`;

/** Shell lines that write the unit and start it now and at every boot. */
export const agentUnitSection = (options: AgentUnitOptions): string => `
${agentRestartGuardSection()}cat > /etc/systemd/system/${NODE_AGENT_UNIT} <<'ALCHEMYAGENTUNIT'
${agentUnit(options)}ALCHEMYAGENTUNIT
systemctl daemon-reload
systemctl enable --now ${NODE_AGENT_UNIT}
log "first-boot setup finished"
`;
