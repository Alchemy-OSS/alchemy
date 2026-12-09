import { createHash } from "node:crypto";
import {
	NODE_IDEMPOTENCY_HEADER,
	type NodeProvider,
	type NodeView,
} from "@alchemy/shared/nodes";

import type { AzureConfig } from "../../src/config-azure";
import type { NodeHttpsConfig } from "../../src/config-node-https";
import { DEFAULT_LIMIT_MAX, type NodeApiConfig } from "../../src/config-nodes";
import { AzureVms } from "../../src/nodes/azure-vm";
import type { NodeDns } from "../../src/nodes/node-https";
import {
	type NodePlacement,
	type NodeProvisioner,
	nodeNotAllowed,
	type ProviderBoot,
	type ProviderNode,
} from "../../src/nodes/node-provider";
import type { NodeService } from "../../src/nodes/node-service";
import { createNodeService } from "../../src/nodes/node-wiring";
import { INTERNAL_NODES_PATH } from "../../src/routes/internal-nodes";
import { createTestApp } from "./app";
import { FakeArm, testAzureConfig } from "./fake-arm";

/**
 * The internal node API end to end for tests: the real routes, node
 * service, node agent hub and Azure provider, with Azure faked at the
 * HTTP boundary (./fake-arm.ts), or the service alone on an in-memory
 * provider ({@link MemoryProvider}).
 */

export const RYU_KEY = "ryu-test-key-0123456789abcdef";
export const OTHER_KEY = "other-test-key-0123456789abcdef";
export const sha = (text: string) =>
	createHash("sha256").update(text).digest("hex");
/** Fake platform secret ring of the tests (seals workload env). */
export const TEST_SECRETS = [{ value: "s".repeat(32), version: 0 }];

export function testNodeApi(
	overrides: Partial<NodeApiConfig> = {}
): NodeApiConfig {
	return {
		keys: new Map([
			["ryu", sha(RYU_KEY)],
			["other", sha(OTHER_KEY)],
		]),
		limitMax: DEFAULT_LIMIT_MAX,
		maxLive: { byService: new Map(), fallback: 20 },
		maxPerAccount: 2,
		workloadDeadlineMs: 15 * 60_000,
		...overrides,
	};
}

/** A pinned image of the tests (fake digest). */
export const imageAt = (repo: string, hex: string) =>
	`ghcr.io/example/${repo}@sha256:${hex.repeat(64 / hex.length)}`;

export const SECRET_VALUE = "bootstrap-secret-value-not-real-0001";
export const TUNNEL_SECRET = "tunnel-secret-value-not-real-0002";

/** A Ryu-like workload: Core on 7980 and the tunnel connector as a sidecar. */
export const testWorkload = () => ({
	dataPath: "/var/lib/ryu",
	env: { RYU_BOOTSTRAP_KEY: SECRET_VALUE, RYU_NODE_NAME: "trial-1" },
	healthPath: "/healthz",
	image: imageAt("ryu-core", "a"),
	port: 7980,
	sidecars: [
		{
			args: ["tunnel", "--no-autoupdate", "run"],
			env: { TUNNEL_TOKEN: TUNNEL_SECRET },
			image: imageAt("cloudflared", "c"),
			name: "tunnel",
		},
	],
});

export interface AzureWorldOptions {
	api?: NodeApiConfig;
	/** Share the fake Azure of another world (a second API process). */
	arm?: FakeArm;
	azure?: AzureConfig;
	/** Where the world's node names are kept; absent: what `https` names. */
	dns?: NodeDns | null;
	/** HTTPS names of the world's nodes (`NODE_HTTPS_*`); absent: none. */
	https?: NodeHttpsConfig | null;
	paused?: boolean;
}

export function azureWorld(options: AzureWorldOptions = {}) {
	const azure = options.azure ?? testAzureConfig();
	const api = options.api ?? testNodeApi();
	const paused = options.paused ?? false;
	const arm = options.arm ?? new FakeArm(azure);
	const nodes = createNodeService(
		{
			azure,
			hetznerNodes: null,
			nodeApi: api,
			nodeHttps: options.https ?? null,
			platformSecrets: TEST_SECRETS,
			publicApiUrl: "https://api.example.com",
			sshKeys: null,
			startsPaused: paused,
		},
		{
			azureVms: new AzureVms(arm.client(), azure),
			dns: options.dns,
			dnsRetryDelaysMs: [1, 1],
			hetznerNodes: null,
		}
	) as NodeService;
	const t = createTestApp({
		config: { azure, nodeApi: api, startsPaused: paused },
		nodes,
	});
	const call = (
		method: string,
		path: string,
		init: { body?: unknown; key?: string | null; idem?: string } = {}
	) => {
		const headers: Record<string, string> = {
			"content-type": "application/json",
		};
		const key = init.key === undefined ? RYU_KEY : init.key;
		if (key) {
			headers.authorization = `Bearer ${key}`;
		}
		if (init.idem) {
			headers[NODE_IDEMPOTENCY_HEADER] = init.idem;
		}
		return t.app.request(`${INTERNAL_NODES_PATH}${path}`, {
			body: init.body === undefined ? undefined : JSON.stringify(init.body),
			headers,
			method,
		});
	};
	const request = (accountId: string, idem: string, extra = {}) =>
		call("POST", "/nodes", {
			body: {
				accountId,
				kind: "ryu_node",
				ports: [{ port: 8443, protocol: "tcp" }],
				...extra,
			},
			idem,
		});
	const view = async (response: Response) =>
		((await response.json()) as { node: NodeView }).node;
	return { api, arm, azure, call, nodes, request, view };
}

export const AGENT_TOKEN_LINE = /^AGENT_TOKEN=(.+)$/m;

export const decoded = (value: unknown) =>
	Buffer.from(String(value), "base64").toString("utf8");

/** A provider that is not Azure: records what the service asks of it. */
export class MemoryProvider implements NodeProvisioner {
	readonly name: NodeProvider;
	readonly created: { boot: ProviderBoot; node: ProviderNode }[] = [];
	readonly deleted: ProviderNode[] = [];
	readonly stopped: ProviderNode[] = [];
	readonly started: { boot: ProviderBoot; node: ProviderNode }[] = [];
	fail: Error | null = null;

	constructor(name = "azure" as NodeProvider) {
		this.name = name;
	}

	placement(
		size: string | undefined,
		region: string | undefined
	): NodePlacement {
		if (size && size !== "small" && size !== "large") {
			throw nodeNotAllowed(`Size ${size} is not allowed`);
		}
		if (region && region !== "test-region" && region !== "second-region") {
			throw nodeNotAllowed(`Region ${region} is not allowed`);
		}
		return { region: region ?? "test-region", size: size ?? "small" };
	}

	create(node: ProviderNode, boot: ProviderBoot) {
		if (this.fail) {
			return Promise.reject(this.fail);
		}
		this.created.push({ boot, node });
		return Promise.resolve({ ipv4: "198.51.100.7" });
	}

	stop(node: ProviderNode) {
		if (this.fail) {
			return Promise.reject(this.fail);
		}
		this.stopped.push(node);
		return Promise.resolve();
	}

	start(node: ProviderNode, boot: ProviderBoot) {
		if (this.fail) {
			return Promise.reject(this.fail);
		}
		this.started.push({ boot, node });
		return Promise.resolve({ ipv4: "198.51.100.8" });
	}

	delete(node: ProviderNode) {
		this.deleted.push(node);
		return Promise.resolve();
	}
}
