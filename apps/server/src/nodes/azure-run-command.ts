import type { AzureConfig } from "../config-azure";
import type { ArmClient } from "./arm-client";
import { isArmNotFound, vmGone } from "./azure-guard";
import { azureNames, COMPUTE_API_VERSION } from "./azure-resources";
import { azureGroupPath, scopedArmClient } from "./azure-scope";
import type { NodeSpec } from "./node-spec";

/** What Azure answers when the script has ended: one or more status texts. */
interface RunCommandResult {
	value?: { message?: string }[];
}

/**
 * Azure Run Command: a shell script run as root on a running VM, through
 * the VM's own Azure agent (no SSH, no open port). Azure runs one at a time
 * per VM and keeps the last 4 KB of its output.
 */
export class AzureRunCommand {
	private readonly arm: ArmClient;
	private readonly groupPath: string;

	constructor(arm: ArmClient, config: AzureConfig) {
		this.groupPath = azureGroupPath(config);
		this.arm = scopedArmClient(arm, this.groupPath);
	}

	/**
	 * Run `script` and resolve its output. Azure does not say that a script
	 * failed, so the script has to print its own outcome. Never put a secret
	 * in it: Azure keeps the text on the VM.
	 */
	async run(
		spec: Pick<NodeSpec, "id" | "kind">,
		script: string,
		timeoutMs: number
	): Promise<string> {
		const { vm } = azureNames(spec);
		try {
			const result = await this.arm.call<RunCommandResult>({
				apiVersion: COMPUTE_API_VERSION,
				body: { commandId: "RunShellScript", script: script.split("\n") },
				method: "POST",
				operationTimeoutMs: timeoutMs,
				path: `${this.groupPath}/providers/Microsoft.Compute/virtualMachines/${vm}/runCommand`,
			});
			return (result?.value ?? [])
				.map((status) => status.message ?? "")
				.join("\n");
		} catch (error) {
			if (isArmNotFound(error)) {
				throw vmGone(vm);
			}
			throw error;
		}
	}
}
