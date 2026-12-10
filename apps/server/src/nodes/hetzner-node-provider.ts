import { splitList } from "@alchemy/infra/boot-shell";
import {
	HETZNER_NODE_STATE_DIR,
	hetznerNodeUserData,
} from "@alchemy/infra/hetzner-node-boot";
import { nodeAgentEnv } from "@alchemy/infra/node-agent-boot";

import type { HetznerNodeConfig } from "../config-hetzner-nodes";
import type { HetznerNodeSpec, HetznerNodes } from "./hetzner-nodes";
import {
	type NodePlacement,
	type NodeProvisioner,
	nodeNotAllowed,
	type ProviderBoot,
	type ProviderNode,
} from "./node-provider";

export interface HetznerNodeProviderOptions {
	cloud: HetznerNodes;
	/** The agents' control plane URL (`PUBLIC_API_URL`). */
	controlPlaneUrl: string;
	hetzner: HetznerNodeConfig;
	/** Operator break-glass keys (GS_SSH_KEYS). */
	sshKeys: string | null;
}

/**
 * Requested nodes on Hetzner Cloud (`NODE_HETZNER_*`): one server each,
 * with a Volume for the workload data and the agent state, a Primary IPv4
 * and a Firewall that opens the node's ports to `NODE_HETZNER_INBOUND_SOURCES`
 * only.
 *
 * Hetzner bills a server that is off, so stop deletes the server and keeps
 * the Volume and the Primary IPv4 (cents a month instead of the server's
 * price); start creates a new server from the image with the same Volume
 * and address. Each server boots with its own agent token in `user_data`
 * (../../../../packages/infra/src/hetzner-node-boot.ts), so the token of
 * the previous server is dead with it. Caller tags stay in Alchemy: Hetzner
 * label values refuse characters node tags allow, so resources carry only
 * Alchemy's own labels.
 */
export class HetznerNodeProvider implements NodeProvisioner {
	readonly name = "hetzner" as const;
	private readonly options: HetznerNodeProviderOptions;

	constructor(options: HetznerNodeProviderOptions) {
		this.options = options;
	}

	placement(
		size: string | undefined,
		region: string | undefined
	): NodePlacement {
		const { hetzner } = this.options;
		const chosen = size ?? hetzner.serverType;
		if (!hetzner.serverTypes.includes(chosen)) {
			throw nodeNotAllowed(
				`Size ${chosen} is not allowed (allowed: ${hetzner.serverTypes.join(", ")})`
			);
		}
		const where = region ?? hetzner.location;
		if (!hetzner.locations.includes(where)) {
			throw nodeNotAllowed(
				`Region ${where} is not allowed (allowed: ${hetzner.locations.join(", ")})`
			);
		}
		return { region: where, size: chosen };
	}

	private spec(node: ProviderNode): HetznerNodeSpec {
		const { hetzner } = this.options;
		return {
			https: node.https,
			id: node.id,
			image: hetzner.image,
			kind: node.kind,
			location: node.region,
			ports: node.ports,
			serverType: node.size,
			sources: hetzner.inboundSources,
			volumeGb: hetzner.volumeGb,
		};
	}

	private userData(
		node: ProviderNode,
		boot: ProviderBoot,
		volumeId: number
	): string {
		const { controlPlaneUrl, hetzner, sshKeys } = this.options;
		return hetznerNodeUserData({
			agentBundleSha256: hetzner.agentBundleSha256,
			agentBundleUrl: hetzner.agentBundleUrl,
			agentEnv: nodeAgentEnv({
				controlPlaneUrl,
				nodeId: node.id,
				role: "node",
				stateDir: HETZNER_NODE_STATE_DIR,
				token: boot.agentToken,
			}),
			authorizedKeys: splitList(sshKeys ?? undefined),
			volumeId,
		});
	}

	/**
	 * The node's server with its Volume, Firewall and Primary IPv4, booted
	 * with `boot.agentToken`. A server left from an earlier attempt booted
	 * with an older token, which is dead: it is replaced, so calling this
	 * again completes a half-done create with the token of this call.
	 */
	async create(
		node: ProviderNode,
		boot: ProviderBoot
	): Promise<{ ipv4: string | null }> {
		const { cloud } = this.options;
		const spec = this.spec(node);
		const firewallId = await cloud.ensureFirewall(spec);
		const volumeId = await cloud.ensureVolume(spec);
		await this.stop(node);
		const server = await cloud.createServer(
			spec,
			{
				firewallId,
				keptIp: await cloud.findPrimaryIp(spec.id),
				volumeId,
			},
			this.userData(node, boot, volumeId)
		);
		if (server.ipv4Id !== null) {
			await cloud.keepPrimaryIp(spec, server.ipv4Id);
		}
		return { ipv4: server.ipv4 };
	}

	/** Deletes the server; the Volume and the Primary IPv4 stay. */
	async stop(node: ProviderNode): Promise<void> {
		const { cloud } = this.options;
		const server = await cloud.findServer(node.id);
		if (server) {
			await cloud.deleteServer(server);
		}
	}

	/** A new server with a fresh token, on the kept Volume and address. */
	start(
		node: ProviderNode,
		boot: ProviderBoot
	): Promise<{ ipv4: string | null }> {
		return this.create(node, boot);
	}

	async delete(node: ProviderNode): Promise<void> {
		await this.stop(node);
		await this.options.cloud.deleteKept(node.id);
	}
}
