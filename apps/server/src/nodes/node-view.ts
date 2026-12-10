import { createHash } from "node:crypto";

import type { NodeLean } from "@alchemy/db/models/node.model";
import { nodePublicUrl } from "@alchemy/shared/node-https";
import type { NodeRequest, NodeView } from "@alchemy/shared/nodes";

import type { NodeHttpsConfig } from "../config-node-https";
import { httpsInbound } from "./node-https";
import type { ProviderNode } from "./node-provider";

/**
 * Canonical JSON (sorted keys) of a request body, hashed (env values
 * included, never stored in clear). `https: false` is left out, so a
 * request stored before the field existed still answers its key.
 */
export function requestHash(request: NodeRequest): string {
	const body = { ...request, https: request.https || undefined };
	const canonical = (value: unknown): unknown => {
		if (Array.isArray(value)) {
			return value.map(canonical);
		}
		if (value && typeof value === "object") {
			return Object.fromEntries(
				Object.entries(value as Record<string, unknown>)
					.filter(([, entry]) => entry !== undefined)
					.sort(([a], [b]) => a.localeCompare(b))
					.map(([key, entry]) => [key, canonical(entry)])
			);
		}
		return value;
	};
	return createHash("sha256")
		.update(JSON.stringify(canonical(body)))
		.digest("hex");
}

const iso = (date: Date | null | undefined): string | null =>
	date ? date.toISOString() : null;

/** A node as the internal API answers it: never its workload env, sealed or not. */
export function nodeView(node: NodeLean): NodeView {
	const { workload } = node;
	return {
		accountId: node.accountId,
		agentConnectedAt: iso(node.agentConnectedAt),
		agentLastSeenAt: iso(node.agentLastSeenAt),
		createdAt: node.createdAt.toISOString(),
		error: node.error,
		errorCode: node.errorCode ?? null,
		id: node._id.toString(),
		ipv4: node.ipv4,
		kind: node.kind,
		limitHit: node.limitHit ?? null,
		limits: node.limits
			? {
					cpuPercent: node.limits.cpuPercent,
					egressGbPerMonth: node.limits.egressGbPerMonth,
					egressMbps: node.limits.egressMbps,
					memoryMb: node.limits.memoryMb,
				}
			: null,
		ports: node.ports.map((port) => ({
			port: port.port,
			protocol: port.protocol,
		})),
		provider: node.provider,
		publicUrl: node.hostname ? nodePublicUrl(node.hostname) : null,
		publicUrlReadyAt: iso(workload?.httpsReadyAt),
		readyAt: iso(node.readyAt),
		region: node.region,
		releasedAt: iso(node.releasedAt),
		size: node.size,
		status: node.status,
		tags: { ...(node.tags ?? {}) },
		usage: node.usage
			? {
					cpuSecondsLast24h: node.usage.cpuSecondsLast24h,
					egressBytesThisMonth: node.usage.egressBytesThisMonth,
				}
			: null,
		workload: workload
			? {
					healthyAt: iso(workload.healthyAt),
					image: workload.image,
					restarts: workload.restarts,
					state: workload.state,
				}
			: null,
	};
}

/** A stored node as its provider sees it (its HTTPS port under the current config). */
export const providerNode = (
	node: NodeLean,
	https: NodeHttpsConfig | null
): ProviderNode => ({
	https: httpsInbound(https, node),
	id: node._id.toString(),
	kind: node.kind,
	ports: node.ports,
	region: node.region,
	size: node.size,
	tags: node.tags ?? {},
});
