import { azureNodeCustomData } from "@alchemy/infra/azure-node-boot";
import { splitList } from "@alchemy/infra/boot-shell";
import { nodeAgentEnv } from "@alchemy/infra/node-agent-boot";

import { AZURE_ENV, type AzureConfig, azureAgentBundle } from "../config-azure";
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
 * `AZURE_LOCATION` or a region of `AZURE_REGIONS` (each with its subnet),
 * sized from `AZURE_VM_SIZE` / `AZURE_ALLOWED_VM_SIZES`, at most
 * `AZURE_MAX_NODES` of them, a public IPv4 unless
 * `AZURE_NODE_PUBLIC_IP=false`, the agent installed by cloud-init
 * (customData) with its role and token in userData. What reaches a node
 * is the subnet NSG's business by default; with `AZURE_NODE_NSG=node` the
 * node's own NSG opens its ports to `AZURE_NODE_INBOUND_SOURCES` and its
 * HTTPS port to `NODE_HTTPS_SOURCES`. Stop deallocates (disk kept, no
 * compute billed); start writes a fresh token to userData first, so the
 * old token is dead before the VM runs again. Create and start are
 * refused by the cost guard inside {@link AzureVms}; `admit` only gives a
 * caller that answer early.
 */
export class AzureNodeProvider implements NodeProvisioner {
	readonly name = "azure" as const;
	private readonly options: AzureNodeProviderOptions;

	constructor(options: AzureNodeProviderOptions) {
		this.options = options;
	}

	get maxLive(): number {
		return this.options.azure.maxNodes;
	}

	admit(action: "create" | "start"): Promise<void> {
		return this.options.vms.assertGuardOpen(`${action} a VM`);
	}

	placement(
		size: string | undefined,
		region: string | undefined
	): NodePlacement {
		const { azure } = this.options;
		const chosen = size ?? azure.vmSize;
		if (!azure.sizes.includes(chosen)) {
			throw nodeNotAllowed(
				`Size ${chosen} is not allowed (allowed: ${azure.sizes.join(", ")})`
			);
		}
		const where = region ?? azure.location;
		if (!azure.regions.has(where)) {
			throw nodeNotAllowed(
				`Region ${where} is not allowed (allowed: ${[...azure.regions.keys()].join(", ")})`
			);
		}
		return { region: where, size: chosen };
	}

	/** The node's Azure spec: its ports, open to the configured gateway sources only. */
	private spec(node: ProviderNode): NodeSpec {
		const { azure } = this.options;
		return {
			https: node.https,
			id: node.id,
			kind: node.kind,
			ports: [...node.ports],
			publicIp: azure.nodePublicIp,
			region: node.region,
			size: node.size,
			sources: azure.nodeInboundSources,
			tags: node.tags,
		};
	}

	private agentEnv(node: ProviderNode, boot: ProviderBoot): string {
		return nodeAgentEnv({
			controlPlaneUrl: this.options.controlPlaneUrl,
			nodeId: node.id,
			role: "node",
			token: boot.agentToken,
		});
	}

	async create(
		node: ProviderNode,
		boot: ProviderBoot
	): Promise<{ ipv4: string | null }> {
		const { azure, sshKeys, vms } = this.options;
		const spec = this.spec(node);
		const bundle = azureAgentBundle(azure);
		if (!bundle) {
			throw new Error(
				`Ryu nodes on Azure need ${AZURE_ENV.agentBundleUrl} and ${AZURE_ENV.agentBundleSha256}`
			);
		}
		await vms.create(spec, {
			customData: azureNodeCustomData({
				agentBundleSha256: bundle.sha256,
				agentBundleUrl: bundle.url,
				authorizedKeys: splitList(sshKeys ?? undefined),
			}),
			userData: this.agentEnv(node, boot),
		});
		return { ipv4: spec.publicIp ? await vms.publicIpv4(spec) : null };
	}

	stop(node: ProviderNode): Promise<void> {
		return this.options.vms.deallocate(this.spec(node));
	}

	async start(
		node: ProviderNode,
		boot: ProviderBoot
	): Promise<{ ipv4: string | null }> {
		const { vms } = this.options;
		const spec = this.spec(node);
		await vms.start(spec, { userData: this.agentEnv(node, boot) });
		return { ipv4: spec.publicIp ? await vms.publicIpv4(spec) : null };
	}

	delete(node: ProviderNode): Promise<void> {
		return this.options.vms.delete(this.spec(node));
	}
}
