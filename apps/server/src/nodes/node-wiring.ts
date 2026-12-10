import type { AppConfig } from "../config";
import { AzureNodeProvider } from "./azure-node-provider";
import type { AzureVms } from "./azure-vm";
import { HetznerNodeProvider } from "./hetzner-node-provider";
import type { HetznerNodes } from "./hetzner-nodes";
import { NodeAgentHub } from "./node-agent-hub";
import { type NodeDns, nodeDnsFor } from "./node-https";
import { NodeProviders, type NodeProvisioner } from "./node-provider";
import { NodeService } from "./node-service";
import { WorkloadSealer } from "./node-workload";
import { OvhNodeProvider } from "./ovh-node-provider";
import type { OvhNodes } from "./ovh-nodes";

/** The cloud clients of the configured node providers (null: not configured). */
export interface NodeClouds {
	azureVms: AzureVms | null;
	/** Where node names are kept; absent: what the config names (tests pass their own). */
	dns?: NodeDns | null;
	/** Waits between the tries of a DNS write (tests shorten them). */
	dnsRetryDelaysMs?: readonly number[];
	hetznerNodes: HetznerNodes | null;
	/** OVH's client; absent or null: OVH is not configured. */
	ovhNodes?: OvhNodes | null;
}

/** The config of the node providers (`ovh` absent: OVH is not configured). */
type ProviderConfig = Pick<
	AppConfig,
	"azure" | "hetznerNodes" | "publicApiUrl" | "sshKeys"
> &
	Partial<Pick<AppConfig, "ovh">>;

/**
 * The configured node providers, the default first (Azure, then Hetzner,
 * then OVH).
 * A new cloud is registered here (its config and its `NodeProvisioner`);
 * the node service and the internal node API do not change.
 */
export function nodeProvidersFor(
	config: ProviderConfig,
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
	if (config.ovh && clouds.ovhNodes) {
		providers.push(
			new OvhNodeProvider({
				cloud: clouds.ovhNodes,
				controlPlaneUrl: config.publicApiUrl,
				ovh: config.ovh,
				sshKeys: config.sshKeys,
			})
		);
	}
	return providers;
}

/**
 * The node service of the internal node API, with the hub of its node
 * agents, the sealer of workload env (the platform secrets) and, with
 * `NODE_HTTPS_*`, the HTTPS names of its nodes; null unless the API and a
 * provider are configured.
 */
export function createNodeService(
	config: ProviderConfig &
		Pick<
			AppConfig,
			"nodeApi" | "nodeHttps" | "platformSecrets" | "startsPaused"
		>,
	clouds: NodeClouds
): NodeService | null {
	const providers = nodeProvidersFor(config, clouds);
	if (!config.nodeApi || providers.length === 0) {
		return null;
	}
	const sealer = new WorkloadSealer(config.platformSecrets);
	return new NodeService({
		agents: new NodeAgentHub({ https: config.nodeHttps, sealer }),
		api: config.nodeApi,
		dns: clouds.dns === undefined ? nodeDnsFor(config.nodeHttps) : clouds.dns,
		dnsRetryDelaysMs: clouds.dnsRetryDelaysMs,
		https: config.nodeHttps,
		providers: new NodeProviders(providers),
		sealer,
		startsPaused: config.startsPaused,
	});
}
