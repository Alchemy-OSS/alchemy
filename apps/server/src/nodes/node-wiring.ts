import type { AppConfig } from "../config";
import { AzureNodeProvider } from "./azure-node-provider";
import type { AzureVms } from "./azure-vm";
import { HetznerNodeProvider } from "./hetzner-node-provider";
import type { HetznerNodes } from "./hetzner-nodes";
import { NodeAgentHub } from "./node-agent-hub";
import { NodeProviders, type NodeProvisioner } from "./node-provider";
import { NodeService } from "./node-service";
import { WorkloadSealer } from "./node-workload";

/** The cloud clients of the configured node providers (null: not configured). */
export interface NodeClouds {
	azureVms: AzureVms | null;
	hetznerNodes: HetznerNodes | null;
}

/**
 * The configured node providers, the default first (Azure, then Hetzner).
 * A new cloud is registered here (its config and its `NodeProvisioner`);
 * the node service and the internal node API do not change.
 */
export function nodeProvidersFor(
	config: Pick<
		AppConfig,
		"azure" | "hetznerNodes" | "publicApiUrl" | "sshKeys"
	>,
	clouds: NodeClouds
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
	if (config.hetznerNodes && clouds.hetznerNodes) {
		providers.push(
			new HetznerNodeProvider({
				cloud: clouds.hetznerNodes,
				controlPlaneUrl: config.publicApiUrl,
				hetzner: config.hetznerNodes,
				sshKeys: config.sshKeys,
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
		| "hetznerNodes"
		| "nodeApi"
		| "platformSecrets"
		| "publicApiUrl"
		| "sshKeys"
		| "startsPaused"
	>,
	clouds: NodeClouds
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
