import type { AzureConfig } from "../config-azure";
import { azureTagValue } from "../config-azure-tags";
import { errorMessage } from "../lib/logger";
import { type ArmClient, ArmError } from "./arm-client";
import { ProviderRefusal } from "./provider-refusal";

/**
 * The cost guard of the Azure driver. The operator's guard protects the
 * subscription's budget: when spending must stop it sets a tag on the
 * resource group (`AZURE_GUARD_TAG`, value "stopped") and then stops or
 * removes the VMs. The driver's side of that contract is here and in
 * ./azure-vm.ts:
 *
 * (a) before every VM create and every VM start the resource group is
 *     read, and the call is refused while the tag says stopped;
 * (b) a 404 on the resource group or on a VM means the guard removed it:
 *     the caller is told `resource_gone` and nothing is recreated;
 * (c) the check fails closed: any answer but a clean 200 refuses.
 *
 * Stop, deallocate and delete never ask the guard: they only reduce cost.
 */

/** API version of the resource group read. */
export const RESOURCE_GROUP_API_VERSION = "2021-04-01";
/** The tag value that stops creates and starts (compared trimmed, case-insensitive). */
export const GUARD_STOPPED_VALUE = "stopped";

/** Whether an ARM error is "this does not exist". */
export const isArmNotFound = (error: unknown): error is ArmError =>
	error instanceof ArmError && error.status === 404;

/** Whether an ARM error says the resource group itself is gone. */
export const isGroupNotFound = (error: unknown): boolean =>
	error instanceof ArmError && error.code === "ResourceGroupNotFound";

/** The refusal of a call whose VM (or its resource group) is not there any more. */
export const vmGone = (name: string): ProviderRefusal =>
	new ProviderRefusal(
		"resource_gone",
		`The VM ${name} no longer exists in Azure: it was removed outside Alchemy (the cost guard does this). Nothing is recreated or restarted; release the node to clean up`
	);

export class AzureGuard {
	private readonly arm: ArmClient;
	private readonly groupPath: string;
	private readonly tag: string;
	private readonly resourceGroup: string;

	constructor(
		arm: ArmClient,
		groupPath: string,
		config: Pick<AzureConfig, "guardTag" | "resourceGroup">
	) {
		this.arm = arm;
		this.groupPath = groupPath;
		this.tag = config.guardTag;
		this.resourceGroup = config.resourceGroup;
	}

	private gone(): ProviderRefusal {
		return new ProviderRefusal(
			"resource_gone",
			`The resource group ${this.resourceGroup} does not exist in Azure: it was removed outside Alchemy (the cost guard does this). Nothing is created or started`
		);
	}

	/**
	 * Throws a {@link ProviderRefusal} unless the resource group answers a
	 * clean 200 and its guard tag does not say stopped. `action` names what
	 * is refused ("create a VM").
	 */
	async assertOpen(action: string): Promise<void> {
		let group: { tags?: Record<string, unknown> | null } | null;
		try {
			group = await this.arm.call<{ tags?: Record<string, unknown> | null }>({
				apiVersion: RESOURCE_GROUP_API_VERSION,
				method: "GET",
				path: this.groupPath,
			});
		} catch (error) {
			if (isArmNotFound(error)) {
				throw this.gone();
			}
			throw new ProviderRefusal(
				"guard_stopped",
				`Refused to ${action}: the cost guard's state on resource group ${this.resourceGroup} could not be read, so it counts as stopped (${errorMessage(error)})`
			);
		}
		if (group === null || typeof group !== "object") {
			throw new ProviderRefusal(
				"guard_stopped",
				`Refused to ${action}: the read of resource group ${this.resourceGroup} had no body, so the cost guard counts as stopped`
			);
		}
		const state = azureTagValue(group.tags, this.tag);
		if (state?.trim().toLowerCase() === GUARD_STOPPED_VALUE) {
			throw new ProviderRefusal(
				"guard_stopped",
				`Refused to ${action}: the cost guard has stopped resource group ${this.resourceGroup} (tag ${this.tag}=${GUARD_STOPPED_VALUE})`
			);
		}
	}
}
