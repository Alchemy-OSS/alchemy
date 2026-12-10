import type { NodeLean } from "@alchemy/db/models/node.model";
import {
	NODE_CORS_ENV,
	NODE_HTTPS_PORT,
	type NodeAgentHttps,
	nodeHostname,
} from "@alchemy/shared/node-https";
import type {
	NodeAgentWorkload,
	NodeKind,
	NodeRequest,
} from "@alchemy/shared/nodes";

import type { NodeHttpsConfig } from "../config-node-https";
import { CloudflareDns } from "./cloudflare-dns";
import { nodeNotAllowed } from "./node-provider";

/**
 * The HTTPS name of a node, from the operator's design
 * (`NodeHttpsConfig`, ../config-node-https.ts) to the three places it
 * lands: the DNS record ({@link NodeDns}), the provider's firewall
 * ({@link HttpsInbound}) and the node's agent (the `https` part of its
 * workload, plus the workload's CORS env). Everything here is pure but
 * {@link nodeDnsFor}.
 */

/**
 * Where node names are kept. One implementation today (Cloudflare,
 * ./cloudflare-dns.ts); a design with the operator's own wildcard record
 * has none (`null`): then the control plane touches no DNS.
 */
export interface NodeDns {
	/** Delete the record of `hostname`. Idempotent. */
	remove: (hostname: string) => Promise<void>;
	/** Point `hostname` at `ipv4`. Idempotent. */
	upsert: (hostname: string, ipv4: string) => Promise<void>;
}

/** The DNS the config names; null: none (the operator's own records). */
export function nodeDnsFor(https: NodeHttpsConfig | null): NodeDns | null {
	return https?.cloudflare ? new CloudflareDns(https.cloudflare) : null;
}

/** The HTTPS port of a node as its provider opens it. */
export interface HttpsInbound {
	port: number;
	/** IPv4 CIDRs it is open to (`0.0.0.0/0`: everyone). */
	sources: readonly string[];
}

/**
 * The name of a new node, or null: only a request that asks for one
 * (`https: true`, which the schema ties to a workload) gets a name, so a
 * node reached through its workload's own outbound tunnel has no record
 * and no front even while HTTPS names are configured. 422 when a name is
 * asked for and none are configured, or when the request publishes the
 * HTTPS port itself (the front owns it).
 */
export function hostnameForRequest(
	https: NodeHttpsConfig | null,
	id: string,
	body: Pick<NodeRequest, "https" | "ports" | "workload">
): string | null {
	if (!(body.https && body.workload)) {
		return null;
	}
	if (!https) {
		throw nodeNotAllowed(
			"HTTPS names are not configured on this service: request the node without https"
		);
	}
	if (
		body.ports.some(
			(port) => port.protocol === "tcp" && port.port === NODE_HTTPS_PORT
		)
	) {
		throw nodeNotAllowed(
			`Port ${NODE_HTTPS_PORT}/tcp is the node's HTTPS front; the workload is served there without publishing it`
		);
	}
	return nodeHostname(id, https.domain);
}

/**
 * Who may reach the HTTPS port of a named node; null for a node without a
 * name or while HTTPS names are not configured (the port stays closed).
 */
export function httpsInbound(
	https: NodeHttpsConfig | null,
	node: Pick<NodeLean, "hostname">
): HttpsInbound | null {
	return https && node.hostname
		? { port: NODE_HTTPS_PORT, sources: https.sources }
		: null;
}

/** The front as the node's agent runs it; null as {@link httpsInbound}. */
export function agentHttps(
	https: NodeHttpsConfig | null,
	node: Pick<NodeLean, "hostname">
): NodeAgentHttps | null {
	if (!(https && node.hostname)) {
		return null;
	}
	return {
		acmeCa: https.acmeCa,
		acmeEmail: https.acmeEmail,
		certPem: https.cert?.certPem ?? null,
		host: node.hostname,
		image: https.proxyImage,
		keyPem: https.cert?.keyPem ?? null,
		tls: https.tls,
	};
}

/**
 * The workload with its HTTPS front and, when the config names browser
 * origins and the caller's env does not, the CORS env of the node's kind.
 */
export function withHttps(
	workload: NodeAgentWorkload | null,
	node: Pick<NodeLean, "hostname"> & { kind: NodeKind },
	https: NodeHttpsConfig | null
): NodeAgentWorkload | null {
	const front = agentHttps(https, node);
	if (!(workload && front)) {
		return workload;
	}
	const corsEnv = NODE_CORS_ENV[node.kind];
	const env =
		corsEnv && https?.corsOrigins && !(corsEnv in workload.env)
			? { ...workload.env, [corsEnv]: https.corsOrigins }
			: workload.env;
	return { ...workload, env, https: front };
}
