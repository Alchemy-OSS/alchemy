import {
	agentUpdateOutcome,
	azureAgentUpdateScript,
} from "@alchemy/infra/azure-agent-update";

import { createLogger, errorMessage } from "../../lib/logger";
import { ArmError } from "../../nodes/arm-client";
import type { AzureVms } from "../../nodes/azure-vm";
import type { NodeSpec } from "../../nodes/node-spec";
import type { AgentBundleSource } from "../../services/agent-bundle-host";
import type { DriverContext } from "./types";

const log = createLogger("azure-agent-update");

/** How long a job waits for the update before it goes on with the old agent. */
export const AGENT_UPDATE_TIMEOUT_MS = 5 * 60_000;

export interface AgentUpdateInput {
	bundle: () => AgentBundleSource;
	/** Load the new agent now; false when the job reboots the VM next. */
	restart: boolean;
}

/**
 * Issue #123: give a running VM the current agent bundle. Azure runs the
 * first-boot script, which installs the agent, once in a VM's life. An
 * update that fails never fails the job: the server starts with the agent
 * it has, the job log says so, and the panel keeps offering the update.
 */
export async function updateAzureAgent(
	ctx: Pick<DriverContext, "log">,
	vms: Pick<AzureVms, "commands">,
	spec: NodeSpec,
	input: AgentUpdateInput
): Promise<void> {
	ctx.log("Azure: installing the current agent on the VM...");
	try {
		const { sha256, url } = await input.bundle().resolve();
		const output = await vms.commands.run(
			spec,
			azureAgentUpdateScript({
				agentBundleSha256: sha256,
				agentBundleUrl: url,
				restart: input.restart,
			}),
			AGENT_UPDATE_TIMEOUT_MS
		);
		const outcome = agentUpdateOutcome(output);
		if (!outcome) {
			throw new Error(`the update did not finish: ${output.slice(-500)}`);
		}
		ctx.log(
			outcome === "updated"
				? "Azure: the agent is updated."
				: "Azure: the VM already has the current agent."
		);
	} catch (error) {
		log.warn("agent update failed", {
			error: errorMessage(error),
			node: spec.id,
		});
		ctx.log(
			`Azure: the agent could not be updated (${error instanceof ArmError ? error.code : "the install did not finish"}). The server goes on with the agent it has; redeploy to try again.`
		);
	}
}
