import type { AzureConfig } from "../config-azure";
import { createArmClient } from "./arm-client";
import { AzureVms } from "./azure-vm";

/** The Azure VM operations of the configured service principal. */
export function azureVmsFor(azure: AzureConfig): AzureVms {
	return new AzureVms(
		createArmClient({
			clientId: azure.clientId,
			clientSecret: azure.clientSecret,
			tenantId: azure.tenantId,
		}),
		azure
	);
}
