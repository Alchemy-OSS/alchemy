import type { AzureConfig } from "../config-azure";
import { createArmClient } from "./arm-client";
import { AzureVms } from "./azure-vm";

/**
 * The Azure VM operations of the configured service principal (against
 * the dev fake when `AZURE_DEV_ARM_URL` is set, which the config takes
 * only with `AZURE_DEV_FAKE=1` and refuses in production).
 */
export function azureVmsFor(azure: AzureConfig): AzureVms {
	return new AzureVms(
		createArmClient({
			...(azure.devArmUrl ? { baseUrl: azure.devArmUrl } : {}),
			clientId: azure.clientId,
			clientSecret: azure.clientSecret,
			tenantId: azure.tenantId,
		}),
		azure
	);
}
