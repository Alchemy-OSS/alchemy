import { shellQuote } from "./boot-shell";
import { nodeBaseUserData } from "./cloud-init";
import {
	AGENT_ENV_LINE,
	type AgentBundleOptions,
	agentBundleSection,
	agentUnitSection,
	assertAgentBundle,
	NODE_AGENT_ENV_FILE,
} from "./node-agent-boot";

/**
 * Boot of an Azure node VM (a game server or a Ryu node): cloud-init
 * `customData` installs Docker, the container egress policy and Bun (the
 * game VM steps, ./cloud-init.ts `nodeBaseUserData`), downloads the agent
 * bundle checked against its pinned sha256, and installs the agent unit
 * (./node-agent-boot.ts).
 *
 * The agent's settings, its token included, are NOT in `customData`
 * (which only runs once and cannot change): they are the VM's `userData`
 * (./node-agent-boot.ts `nodeAgentEnv`), which the control plane replaces
 * before each start with a fresh token. The unit's `ExecStartPre` reads it
 * from the instance metadata service at every start, keeps only
 * well-formed `AGENT_*` lines and writes the root only env file.
 * Containers cannot reach the metadata service: the egress policy drops
 * link-local destinations.
 */

export const AZURE_AGENT_ENV_SCRIPT = "/usr/local/sbin/alchemy-node-env";
/** Instance metadata: the VM's userData, base64. */
export const AZURE_USER_DATA_URL =
	"http://169.254.169.254/metadata/instance/compute/userData?api-version=2021-01-01&format=text";

/** The env script the unit runs before each start (see the module comment). */
const envScript = (): string => `#!/bin/bash
# Writes ${NODE_AGENT_ENV_FILE} from the VM's userData (AGENT_* lines only).
set -euo pipefail
TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT
curl -fsS --noproxy '*' --retry 10 --retry-delay 3 -H Metadata:true \\
  ${shellQuote(AZURE_USER_DATA_URL)} | base64 -d > "$TMP"
install -d -m 700 "$(dirname ${NODE_AGENT_ENV_FILE})"
grep -E '${AGENT_ENV_LINE.source}' "$TMP" > ${NODE_AGENT_ENV_FILE}.new || true
if ! grep -q '^AGENT_TOKEN=.' ${NODE_AGENT_ENV_FILE}.new; then
  echo "alchemy-node-env: userData has no agent token" >&2
  rm -f ${NODE_AGENT_ENV_FILE}.new
  exit 1
fi
chmod 600 ${NODE_AGENT_ENV_FILE}.new
mv -f ${NODE_AGENT_ENV_FILE}.new ${NODE_AGENT_ENV_FILE}
`;

/** The node's first-boot script (Azure `customData`). */
export function azureNodeCustomData(options: AgentBundleOptions): string {
	assertAgentBundle(options);
	const envSection = `cat > ${AZURE_AGENT_ENV_SCRIPT} <<'ALCHEMYNODEENV'
${envScript()}ALCHEMYNODEENV
chmod 755 ${AZURE_AGENT_ENV_SCRIPT}
`;
	return [
		nodeBaseUserData({ authorizedKeys: options.authorizedKeys }),
		agentBundleSection(options),
		envSection,
		agentUnitSection({
			cloud: "Azure",
			envFileFromPre: true,
			execStartPre: AZURE_AGENT_ENV_SCRIPT,
		}),
	].join("");
}
