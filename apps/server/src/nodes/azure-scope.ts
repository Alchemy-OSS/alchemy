import type { AzureConfig } from "../config-azure";
import { type ArmClient, ArmError, type ArmRequest } from "./arm-client";

/**
 * The one scope every ARM call of the driver stays in: the configured
 * resource group. The service principal has rights on that group only, so
 * a path above it (a subscription-wide list, another group, a resource
 * group create) would be refused by Azure; it is refused here first, before
 * anything is sent, so a future change cannot add one unnoticed.
 */

/** `/subscriptions/<id>/resourceGroups/<name>` of the config. */
export const azureGroupPath = (
	config: Pick<AzureConfig, "resourceGroup" | "subscriptionId">
): string =>
	`/subscriptions/${config.subscriptionId}/resourceGroups/${config.resourceGroup}`;

/** Whether `path` is the resource group itself or something inside it. */
export const inAzureGroup = (path: string, group: string): boolean => {
	const lower = path.toLowerCase();
	const scope = group.toLowerCase();
	return (
		(lower === scope || lower.startsWith(`${scope}/`)) && !lower.includes("..")
	);
};

/** `arm`, limited to calls inside `group`; anything else throws unsent. */
export function scopedArmClient(arm: ArmClient, group: string): ArmClient {
	return {
		call: <T>(request: ArmRequest) => {
			if (!inAzureGroup(request.path, group)) {
				return Promise.reject(
					new ArmError(
						403,
						"OutsideResourceGroup",
						`${request.method} ${request.path} is outside the configured resource group and was not sent`
					)
				);
			}
			return arm.call<T>(request);
		},
	};
}
