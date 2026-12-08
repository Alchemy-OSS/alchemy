import type { AppConfig } from "../config";
import { AzureNodeProvider } from "./azure-node-provider";
import type { AzureVms } from "./azure-vm";
import { NodeAgentHub } from "./node-agent-hub";
import { NodeProviders, type NodeProvisioner } from "./node-provider";
import { NodeService } from "./node-service";
import { WorkloadSealer } from "./node-workload";

/**
 * The configured node providers, the default first. A new cloud is
 * registered here (its config and its `NodeProvisioner`); the node
 * service and the internal node API do not change.
 */
export function nodeProvidersFor(
	config: Pick<AppConfig, "azure" | "publicApiUrl" | "sshKeys">,
	clouds: { azureVms: AzureVms | null }
): NodeProvisioner[] {
	const providers: NodeProvisioner[] = [];
	if (config.azure && clouds.azureVms) {
		providers.push(
			new AzureNodeProvider({
				azure: config.azure,
				controlPlaneUrl: config.publicApiUrl,
				sshKeys: config.sshKeys,
				vms: clouds.azureVms,
			})
		);
	}
	return providers;
}

/**
 * The node service of the internal node API, with the hub of its node
 * agents and the sealer of workload env (the platform secrets); null
 * unless the API and a provider are configured.
 */
export function createNodeService(
	config: Pick<
		AppConfig,
		| "azure"
		| "nodeApi"
		| "platformSecrets"
		| "publicApiUrl"
		| "sshKeys"
		| "startsPaused"
	>,
	clouds: { azureVms: AzureVms | null }
): NodeService | null {
	const providers = nodeProvidersFor(config, clouds);
	if (!config.nodeApi || providers.length === 0) {
		return null;
	}
	const sealer = new WorkloadSealer(config.platformSecrets);
	return new NodeService({
		agents: new NodeAgentHub({ sealer }),
		api: config.nodeApi,
		providers: new NodeProviders(providers),
		sealer,
		startsPaused: config.startsPaused,
	});
}
