import {
	azureAgentEnv,
	azureNodeCustomData,
} from "@alchemy/infra/azure-node-boot";
import { splitList } from "@alchemy/infra/boot-shell";

import type { AzureConfig } from "../config-azure";
import type { AzureVms } from "./azure-vm";
import {
	type NodePlacement,
	type NodeProvisioner,
	nodeNotAllowed,
	type ProviderBoot,
	type ProviderNode,
} from "./node-provider";
import type { NodeSpec } from "./node-spec";

export interface AzureNodeProviderOptions {
	azure: AzureConfig;
	/** The agents' control plane URL (`PUBLIC_API_URL`). */
	controlPlaneUrl: string;
	/** Operator break-glass keys (GS_SSH_KEYS). */
	sshKeys: string | null;
	vms: AzureVms;
}

/**
 * Requested nodes on Azure: one VM each in `AZURE_RESOURCE_GROUP`, in
 * `AZURE_LOCATION`, sized from `AZURE_VM_SIZE` / `AZURE_VM_SIZES`, its
 * ports open to `AZURE_NODE_INBOUND_SOURCES` only, the agent installed
 * by cloud-init (customData) with its token in userData.
 */
export class AzureNodeProvider implements NodeProvisioner {
	readonly name = "azure" as const;
	private readonly options: AzureNodeProviderOptions;

	constructor(options: AzureNodeProviderOptions) {
		this.options = options;
	}

	placement(size: string | undefined): NodePlacement {
		const { azure } = this.options;
		const chosen = size ?? azure.vmSize;
		if (!azure.sizes.includes(chosen)) {
			throw nodeNotAllowed(
				`Size ${chosen} is not allowed (allowed: ${azure.sizes.join(", ")})`
			);
		}
		return { region: azure.location, size: chosen };
	}

	/** The node's Azure spec: its ports, open to the configured gateway sources only. */
	private spec(node: ProviderNode): NodeSpec {
		return {
			id: node.id,
			kind: node.kind,
			ports: [...node.ports],
			size: node.size,
			sources: this.options.azure.nodeInboundSources,
		};
	}

	async create(
		node: ProviderNode,
		boot: ProviderBoot
	): Promise<{ ipv4: string | null }> {
		const { azure, controlPlaneUrl, sshKeys, vms } = this.options;
		const spec = this.spec(node);
		await vms.create(spec, {
			customData: azureNodeCustomData({
				agentBundleSha256: azure.agentBundleSha256,
				agentBundleUrl: azure.agentBundleUrl,
				authorizedKeys: splitList(sshKeys ?? undefined),
			}),
			userData: azureAgentEnv({
				controlPlaneUrl,
				nodeId: node.id,
				token: boot.agentToken,
			}),
		});
		return { ipv4: await vms.publicIpv4(spec) };
	}

	delete(node: ProviderNode): Promise<void> {
		return this.options.vms.delete(this.spec(node));
	}
}
