import { splitList } from "@alchemy/infra/boot-shell";
import { nodeAgentEnv } from "@alchemy/infra/node-agent-boot";
import type { OvhInboundRule } from "@alchemy/infra/ovh-inbound";
import {
	OVH_NODE_STATE_DIR,
	ovhNodeUserData,
} from "@alchemy/infra/ovh-node-boot";

import type { OvhConfig } from "../config-ovh";
import {
	type NodePlacement,
	type NodeProvisioner,
	nodeNotAllowed,
	type ProviderBoot,
	type ProviderNode,
} from "./node-provider";
import type { OvhVolume } from "./ovh-api";
import { type OvhNodes, ovhVmNames, publicAddresses } from "./ovh-nodes";

export interface OvhNodeProviderOptions {
	cloud: OvhNodes;
	/** The agents' control plane URL (`PUBLIC_API_URL`). */
	controlPlaneUrl: string;
	ovh: OvhConfig;
	/** Operator break-glass keys (GS_SSH_KEYS). */
	sshKeys: string | null;
}

/** The fixed names of a node's instance and volume. */
export const ovhNodeNames = (nodeId: string) =>
	ovhVmNames(`alchemy-node-${nodeId}`);

/**
 * The inbound rules of a node: each port open to the gateway
 * (`OVH_NODE_INBOUND_SOURCES`) only, and the HTTPS front of a named node
 * (TCP 443) open to `NODE_HTTPS_SOURCES`, on IPv4. Nothing reaches a node
 * on IPv6, as on Hetzner (no IPv6) and Azure (IPv4 rules only).
 */
export function ovhNodeInboundRules(
	node: Pick<ProviderNode, "https" | "ports">,
	sources: readonly string[]
): OvhInboundRule[] {
	const { https } = node;
	const front: OvhInboundRule[] =
		https && https.sources.length > 0
			? [
					{
						ipv6Everyone: false,
						port: https.port,
						protocol: "tcp",
						sources: https.sources,
					},
				]
			: [];
	if (sources.length === 0) {
		return front;
	}
	return [
		...front,
		...node.ports.map((port) => ({
			ipv6Everyone: false,
			port: port.port,
			protocol: port.protocol,
			sources,
		})),
	];
}

/**
 * Requested nodes on OVHcloud Public Cloud (`OVH_*`): one instance each,
 * hourly billed, with a block storage volume for the workload data and the
 * agent state, and an inbound filter on the VM (OVH has no network
 * firewall) that opens the node's ports to `OVH_NODE_INBOUND_SOURCES` only.
 *
 * OVH bills an instance that is shut off, so stop deletes the instance and
 * keeps the volume; start creates a new instance from the image with the
 * same volume (and a new public IPv4: OVH has no address to keep). Each
 * instance boots with its own agent token in its user data
 * (../../../../packages/infra/src/ovh-node-boot.ts), so the token of the
 * previous instance is dead with it. Caller tags stay in Alchemy: OVH
 * instances carry no labels, so resources are found by their names.
 */
export class OvhNodeProvider implements NodeProvisioner {
	readonly name = "ovh" as const;
	private readonly options: OvhNodeProviderOptions;

	constructor(options: OvhNodeProviderOptions) {
		this.options = options;
	}

	placement(
		size: string | undefined,
		region: string | undefined
	): NodePlacement {
		const { ovh } = this.options;
		const chosen = size ?? ovh.nodeFlavor;
		if (!ovh.nodeFlavors.includes(chosen)) {
			throw nodeNotAllowed(
				`Size ${chosen} is not allowed (allowed: ${ovh.nodeFlavors.join(", ")})`
			);
		}
		const where = region ?? ovh.region;
		if (!ovh.regions.includes(where)) {
			throw nodeNotAllowed(
				`Region ${where} is not allowed (allowed: ${ovh.regions.join(", ")})`
			);
		}
		return { region: where, size: chosen };
	}

	private userData(
		node: ProviderNode,
		boot: ProviderBoot,
		volumeId: string
	): string {
		const { controlPlaneUrl, ovh, sshKeys } = this.options;
		return ovhNodeUserData({
			agentBundleSha256: ovh.agentBundleSha256,
			agentBundleUrl: ovh.agentBundleUrl,
			agentEnv: nodeAgentEnv({
				controlPlaneUrl,
				nodeId: node.id,
				role: "node",
				stateDir: OVH_NODE_STATE_DIR,
				token: boot.agentToken,
			}),
			authorizedKeys: splitList(sshKeys ?? undefined),
			inbound: ovhNodeInboundRules(node, ovh.inboundSources),
			volumeId,
		});
	}

	private async ensureVolume(node: ProviderNode): Promise<OvhVolume> {
		const { cloud, ovh } = this.options;
		const names = ovhNodeNames(node.id);
		const found = await cloud.findVolume(node.region, names.volume);
		return (
			found ??
			(await cloud.createVolume({
				description: `Data of Alchemy node ${node.id}`,
				name: names.volume,
				region: node.region,
				sizeGb: ovh.nodeVolumeGb,
			}))
		);
	}

	/**
	 * The node's instance with its volume, booted with `boot.agentToken`.
	 * An instance left from an earlier attempt booted with an older token,
	 * which is dead: it is replaced, so calling this again completes a
	 * half-done create with the token of this call.
	 */
	async create(
		node: ProviderNode,
		boot: ProviderBoot
	): Promise<{ ipv4: string | null }> {
		const { cloud, ovh } = this.options;
		const volume = await this.ensureVolume(node);
		await this.stop(node);
		const { flavor } = await cloud.pickFlavor(node.region, [node.size]);
		const image = await cloud.findImage(node.region, ovh.image);
		await cloud.assertQuota(node.region, {
			cores: flavor.vcpus,
			instances: 1,
			volumeGb: 0,
			volumes: 0,
		});
		const instance = await cloud.createInstance(
			{
				flavorId: flavor.id,
				imageId: image.id,
				name: ovhNodeNames(node.id).instance,
				region: node.region,
				userData: this.userData(node, boot, volume.id),
			},
			volume.id
		);
		return { ipv4: publicAddresses(instance).ipv4 };
	}

	/** Deletes the instance; the volume stays. */
	async stop(node: ProviderNode): Promise<void> {
		const { cloud } = this.options;
		const names = ovhNodeNames(node.id);
		const instance = await cloud.findInstance(node.region, names.instance);
		if (!instance) {
			return;
		}
		const volume = await cloud.findVolume(node.region, names.volume);
		await cloud.removeInstance(instance, volume?.id ?? null);
	}

	/** A new instance with a fresh token, on the kept volume. */
	start(
		node: ProviderNode,
		boot: ProviderBoot
	): Promise<{ ipv4: string | null }> {
		return this.create(node, boot);
	}

	async delete(node: ProviderNode): Promise<void> {
		await this.stop(node);
		const { cloud } = this.options;
		const volume = await cloud.findVolume(
			node.region,
			ovhNodeNames(node.id).volume
		);
		if (volume) {
			await cloud.deleteVolume(volume.id);
		}
	}
}
