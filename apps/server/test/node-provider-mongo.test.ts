import { describe, expect, test } from "bun:test";
import { Node } from "@alchemy/db/models/node.model";
import type { NodeProvider } from "@alchemy/shared/nodes";

import { ApiHttpError } from "../src/lib/errors";
import { hashToken } from "../src/lib/tokens";
import {
	type NodePlacement,
	NodeProviders,
	type NodeProvisioner,
	nodeNotAllowed,
	type ProviderBoot,
	type ProviderNode,
} from "../src/nodes/node-provider";
import { NodeService } from "../src/nodes/node-service";
import { createNodeService } from "../src/nodes/node-wiring";
import { testAzureConfig } from "./helpers/fake-arm";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * The node service talks only to the provider interface: a provider that
 * is not Azure (an in-memory one here) gets the request's placement, the
 * create with the node's agent token and the delete, and the service
 * stores what it answers. The registry picks the default provider, sends
 * an existing node back to its own provider and refuses one that is not
 * configured.
 */

const itMongo = registerMongoSuite({ models: [Node] });

class MemoryProvider implements NodeProvisioner {
	readonly name: NodeProvider;
	readonly created: { boot: ProviderBoot; node: ProviderNode }[] = [];
	readonly deleted: ProviderNode[] = [];
	fail: string | null = null;

	constructor(name = "azure" as NodeProvider) {
		this.name = name;
	}

	placement(size: string | undefined): NodePlacement {
		if (size && size !== "small" && size !== "large") {
			throw nodeNotAllowed(`Size ${size} is not allowed`);
		}
		return { region: "test-region", size: size ?? "small" };
	}

	create(node: ProviderNode, boot: ProviderBoot) {
		if (this.fail) {
			return Promise.reject(new Error(this.fail));
		}
		this.created.push({ boot, node });
		return Promise.resolve({ ipv4: "198.51.100.7" });
	}

	delete(node: ProviderNode) {
		this.deleted.push(node);
		return Promise.resolve();
	}
}

const API = { keys: new Map([["ryu", "a".repeat(64)]]), maxPerAccount: 2 };

const world = (paused = false) => {
	const provider = new MemoryProvider();
	const nodes = new NodeService({
		api: API,
		providers: new NodeProviders([provider]),
		startsPaused: paused,
	});
	return { nodes, provider };
};

describe("NodeProviders", () => {
	const a = new MemoryProvider("azure");
	const b = new MemoryProvider("second" as NodeProvider);
	const providers = new NodeProviders([a, b]);

	test("a request without a provider goes to the first one", () => {
		expect(providers.forRequest(undefined)).toBe(a);
		expect(providers.forRequest("second" as NodeProvider)).toBe(b);
		expect(providers.names()).toEqual(["azure", "second" as NodeProvider]);
	});

	test("a provider that is not configured is a 422 for a request, an error for a node", () => {
		const error = (() => {
			try {
				providers.forRequest("other" as NodeProvider);
			} catch (caught) {
				return caught;
			}
		})();
		expect(error).toBeInstanceOf(ApiHttpError);
		expect((error as ApiHttpError).status).toBe(422);
		expect((error as ApiHttpError).code).toBe("node_not_allowed");
		expect(() => providers.of("other" as NodeProvider)).toThrow(
			"not configured"
		);
	});

	test("no provider, no registry", () => {
		expect(() => new NodeProviders([])).toThrow("at least one provider");
	});

	test("the wiring registers Azure when it is configured, and nothing otherwise", () => {
		const base = {
			nodeApi: API,
			publicApiUrl: "https://api.example.com",
			sshKeys: null,
			startsPaused: false,
		};
		expect(
			createNodeService({ ...base, azure: null }, { azureVms: null })
		).toBe(null);
		expect(
			createNodeService(
				{ ...base, azure: testAzureConfig(), nodeApi: null },
				{ azureVms: null }
			)
		).toBe(null);
	});
});

describe("NodeService on any provider (mongo)", () => {
	itMongo(
		"create gets the placement and the token whose hash is stored",
		async () => {
			const { nodes, provider } = world();
			const { node } = await nodes.request("ryu", "idem-mem-0001", {
				accountId: "a1",
				kind: "ryu_node",
				ports: [{ port: 8443, protocol: "tcp" }],
				size: "large",
			});
			await nodes.settle();
			expect(provider.created).toHaveLength(1);
			const [call] = provider.created;
			expect(call?.node).toMatchObject({
				id: node._id.toString(),
				kind: "ryu_node",
				ports: [{ port: 8443, protocol: "tcp" }],
				region: "test-region",
				size: "large",
			});
			const stored = await Node.findById(node._id).lean();
			expect(stored).toMatchObject({
				ipv4: "198.51.100.7",
				provider: "azure",
				region: "test-region",
				size: "large",
				status: "running",
			});
			expect(stored?.agentTokenHash).toBe(
				hashToken(call?.boot.agentToken ?? "")
			);
		}
	);

	itMongo(
		"the provider's refusal is the API's 422, and nothing is stored",
		async () => {
			const { nodes, provider } = world();
			const refused = await nodes
				.request("ryu", "idem-mem-0002", {
					accountId: "a1",
					kind: "ryu_node",
					ports: [],
					size: "huge",
				})
				.catch((caught: unknown) => caught);
			expect((refused as ApiHttpError).status).toBe(422);
			expect(await Node.countDocuments()).toBe(0);
			expect(provider.created).toEqual([]);
		}
	);

	itMongo(
		"a failed create is stored as failed; release deletes through the provider",
		async () => {
			const { nodes, provider } = world();
			provider.fail = "capacity";
			const { node } = await nodes.request("ryu", "idem-mem-0003", {
				accountId: "a1",
				kind: "ryu_node",
				ports: [],
			});
			await nodes.settle();
			expect((await Node.findById(node._id).lean())?.status).toBe("failed");
			await nodes.release("ryu", node._id.toString());
			await nodes.settle();
			expect(provider.deleted.map((entry) => entry.id)).toEqual([
				node._id.toString(),
			]);
			expect((await Node.findById(node._id).lean())?.status).toBe("released");
		}
	);

	itMongo("while paused the provider is never asked to create", async () => {
		const live = world();
		const { node } = await live.nodes.request("ryu", "idem-mem-0004", {
			accountId: "a1",
			kind: "ryu_node",
			ports: [],
		});
		await live.nodes.settle();
		await Node.updateOne({ _id: node._id }, { $set: { status: "requested" } });
		const paused = world(true);
		await paused.nodes.resume();
		await paused.nodes.settle();
		expect(paused.provider.created).toEqual([]);
		await paused.nodes.release("ryu", node._id.toString());
		await paused.nodes.settle();
		expect(paused.provider.deleted).toHaveLength(1);
	});
});
