import type { AppConfig } from "../config";
import type { AzureConfig } from "../config-azure";
import { createArmClient } from "./arm-client";
import { AzureVms } from "./azure-vm";
import { NodeService } from "./node-service";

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

/** The node service of the internal node API; null unless it and Azure are configured. */
export function createNodeService(
	config: Pick<
		AppConfig,
		"azure" | "nodeApi" | "publicApiUrl" | "sshKeys" | "startsPaused"
	>,
	vms: AzureVms | null
): NodeService | null {
	if (!(config.azure && config.nodeApi && vms)) {
		return null;
	}
	return new NodeService({
		api: config.nodeApi,
		azure: config.azure,
		controlPlaneUrl: config.publicApiUrl,
		sshKeys: config.sshKeys,
		startsPaused: config.startsPaused,
		vms,
	});
}
