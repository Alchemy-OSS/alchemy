import {
	NODE_API_ERRORS,
	type NodeKind,
	type NodePort,
	type NodeProvider,
} from "@alchemy/shared/nodes";

import { ApiHttpError } from "../lib/errors";
import type { HttpsInbound } from "./node-https";

/**
 * The cloud side of a requested node, behind one small interface. The node
 * service (./node-service.ts) and the internal node API talk only to this;
 * each cloud implements it (Azure: ./azure-node-provider.ts) and is
 * registered in ./node-wiring.ts. Adding a cloud means a new `NodeProvider`
 * name (`@alchemy/shared/nodes`), its implementation and one line in the
 * wiring; the node service and the routes stay as they are.
 */

/** A node as its provider sees it: what to create, and what to delete. */
export interface ProviderNode {
	/**
	 * The node's HTTPS port and who may reach it (the operator's
	 * `NODE_HTTPS_SOURCES`, not the gateway sources of `ports`); null: closed.
	 */
	https: HttpsInbound | null;
	id: string;
	kind: NodeKind;
	/** Inbound ports; who may reach them is the provider's config, never the caller's. */
	ports: readonly NodePort[];
	region: string;
	size: string;
	/** Caller tags, copied onto every resource next to the provider's own. */
	tags: Readonly<Record<string, string>>;
}

/** What the node's VM boots with besides its spec. */
export interface ProviderBoot {
	/** The node's agent token in plain text: it goes to the VM only. */
	agentToken: string;
}

/** Where a new node goes and how big it is. */
export interface NodePlacement {
	region: string;
	size: string;
}

export interface NodeProvisioner {
	/**
	 * An early answer for a caller's request: throws a `ProviderRefusal`
	 * (./provider-refusal.ts) while the provider takes no create or start
	 * (Azure: its cost guard). Absent: the provider has no such state. It is
	 * never the only check: `create` and `start` refuse by themselves.
	 */
	admit?: (action: "create" | "start") => Promise<void>;
	/**
	 * Create the node's VM and everything it needs, with the agent installed
	 * and started with `boot.agentToken`. Idempotent: calling it again for a
	 * half-created node completes it. Answers the node's public IPv4.
	 */
	create: (
		node: ProviderNode,
		boot: ProviderBoot
	) => Promise<{ ipv4: string | null }>;
	/** Delete every resource of the node that can bill. Idempotent. */
	delete: (node: ProviderNode) => Promise<void>;
	/**
	 * Live nodes (every status but released) the provider may hold, every
	 * service and account together; absent: no cap of its own.
	 */
	readonly maxLive?: number;
	/** The provider name stored on each of its nodes. */
	readonly name: NodeProvider;
	/**
	 * The placement of a new node: the size and region asked for (absent:
	 * the provider's defaults). Throws {@link nodeNotAllowed} for a size or
	 * region the provider does not allow.
	 */
	placement: (
		size: string | undefined,
		region: string | undefined
	) => NodePlacement;
	/**
	 * Start a stopped VM with a fresh agent token (`boot.agentToken`; the
	 * old one is dead). The disk is the same, so the workload's data is
	 * there. Idempotent. Answers the node's public IPv4.
	 */
	start: (
		node: ProviderNode,
		boot: ProviderBoot
	) => Promise<{ ipv4: string | null }>;
	/**
	 * Stop the VM and release its compute (no compute billed); its disk,
	 * and the data on it, stay. Idempotent.
	 */
	stop: (node: ProviderNode) => Promise<void>;
}

/** 422 `node_not_allowed`: a size, region, limit or provider the config does not allow. */
export const nodeNotAllowed = (message: string) =>
	new ApiHttpError(422, NODE_API_ERRORS.notAllowed, message);

/**
 * The configured providers. A request that names none goes to the first
 * one registered; an existing node goes back to the provider it names.
 */
export class NodeProviders {
	private readonly byName: ReadonlyMap<NodeProvider, NodeProvisioner>;
	private readonly fallback: NodeProvisioner;

	/** Throws on an empty list: no provider, no node service. */
	constructor(providers: readonly NodeProvisioner[]) {
		const [first] = providers;
		if (!first) {
			throw new Error("NodeProviders needs at least one provider");
		}
		this.fallback = first;
		this.byName = new Map(
			providers.map((provider) => [provider.name, provider])
		);
	}

	/** Provider names that are configured, the default first. */
	names(): NodeProvider[] {
		return [...this.byName.keys()];
	}

	/** The provider for a new node; 422 when the one named is not configured. */
	forRequest(name: NodeProvider | undefined): NodeProvisioner {
		if (name === undefined) {
			return this.fallback;
		}
		const provider = this.byName.get(name);
		if (!provider) {
			throw nodeNotAllowed(
				`Provider ${name} is not configured (configured: ${this.names().join(", ")})`
			);
		}
		return provider;
	}

	/** The provider an existing node lives on; throws when it is no longer configured. */
	of(name: NodeProvider): NodeProvisioner {
		const provider = this.byName.get(name);
		if (!provider) {
			throw new Error(`Node provider ${name} is not configured`);
		}
		return provider;
	}
}
