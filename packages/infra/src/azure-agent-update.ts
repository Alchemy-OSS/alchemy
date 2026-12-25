import { scriptPreamble, shellQuote } from "./boot-shell";
import {
	type AgentBundleOptions,
	agentBundleSection,
	agentRestartGuardSection,
	assertAgentBundle,
	NODE_AGENT_DIR,
	NODE_AGENT_UNIT,
} from "./node-agent-boot";

/**
 * The agent update of an Azure node that exists. Its first-boot script
 * (./azure-node-boot.ts) ran once and never runs again, so a start or a
 * reboot alone keeps the agent the node was created with. The control
 * plane sends this script to the running VM (Azure Run Command, as root).
 * It holds no secret: the agent's token stays in the VM's userData.
 */

/** First word of the script's last line; the word after it is the outcome. */
export const AGENT_UPDATE_MARK = "ALCHEMY_AGENT_UPDATE";

export type AgentUpdateOutcome = "current" | "updated";

export interface AgentUpdateOptions
	extends Pick<AgentBundleOptions, "agentBundleSha256" | "agentBundleUrl"> {
	/** Load the new agent now; false when a reboot of the VM follows. */
	restart: boolean;
}

/**
 * Replaces the agent bundle when it is not the pinned one. A failed
 * download or a wrong sha256 ends the script before the swap, so the node
 * keeps the agent it has, and no outcome is printed.
 */
export function azureAgentUpdateScript(options: AgentUpdateOptions): string {
	assertAgentBundle(options);
	const installed = `${options.agentBundleSha256}  ${NODE_AGENT_DIR}/agent.js`;
	const restart = `if ! systemctl restart ${NODE_AGENT_UNIT}; then
  log "the agent did not restart"
  exit 1
fi
`;
	return [
		scriptPreamble("agent update"),
		// Before the check: nodes with the current agent need it too.
		agentRestartGuardSection(),
		`if echo ${shellQuote(installed)} | sha256sum -c - >/dev/null 2>&1; then
  echo "${AGENT_UPDATE_MARK} current"
  exit 0
fi
`,
		agentBundleSection(options),
		options.restart ? restart : "",
		`echo "${AGENT_UPDATE_MARK} updated"\n`,
	].join("");
}

const OUTCOME = new RegExp(`^${AGENT_UPDATE_MARK} (current|updated)\\s*$`, "m");

/** The outcome in the output of the script; null when it did not finish. */
export function agentUpdateOutcome(output: string): AgentUpdateOutcome | null {
	return (OUTCOME.exec(output)?.[1] as AgentUpdateOutcome | undefined) ?? null;
}
