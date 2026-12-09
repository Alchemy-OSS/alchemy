import { Node, type NodeLean } from "@alchemy/db/models/node.model";

import { NODE_HTTPS_ENV } from "../config-node-https";
import type { NodeDns } from "./node-https";

type NamedNode = Pick<NodeLean, "_id" | "dnsRecord" | "hostname">;

/** Waits between the tries of one DNS write (three tries in all). */
export const DNS_RETRY_DELAYS_MS: readonly number[] = [2000, 8000];

/**
 * The node's name could not be pointed at its address (node `errorCode`
 * `https_unavailable`): its VM is up, but must not be reported running.
 */
export class NodeNameError extends Error {
	constructor(hostname: string, cause: unknown) {
		super(
			`The node's HTTPS name ${hostname} could not be pointed at it: ${cause instanceof Error ? cause.message : String(cause)}`
		);
		this.name = "NodeNameError";
	}
}

/**
 * The DNS record of a named node, kept in step with its address. A record
 * is written once the node's VM has its address (create and every start)
 * and removed before that address goes back to its cloud, so a name of
 * ours never points at an address somebody else can get. The node
 * remembers that it may have a record (`dnsRecord`) before the first
 * write, so a record whose answer was lost is still removed at release.
 * Without a DNS of the control plane's (the operator's own wildcard
 * record) nothing is written and nothing is remembered. A node without a
 * name (every node that did not ask for one) is never looked at.
 */
export class NodeNames {
	private readonly dns: NodeDns | null;
	private readonly retryDelaysMs: readonly number[];

	constructor(
		dns: NodeDns | null,
		retryDelaysMs: readonly number[] = DNS_RETRY_DELAYS_MS
	) {
		this.dns = dns;
		this.retryDelaysMs = retryDelaysMs;
	}

	/**
	 * Point the node's name at `ipv4`. Idempotent; a failed write is tried
	 * again after each of the retry delays, then it is a
	 * {@link NodeNameError}.
	 */
	async point(node: NamedNode, ipv4: string | null): Promise<void> {
		const { dns } = this;
		const { hostname } = node;
		if (!(hostname && dns)) {
			return;
		}
		if (ipv4 === null) {
			throw new NodeNameError(hostname, "the node has no public IPv4");
		}
		if (!node.dnsRecord) {
			await Node.updateOne(
				{ _id: node._id },
				{ $set: { dnsRecord: true } }
			).exec();
		}
		for (const delayMs of [...this.retryDelaysMs, null]) {
			try {
				return await dns.upsert(hostname, ipv4);
			} catch (error) {
				if (delayMs === null) {
					throw new NodeNameError(hostname, error);
				}
				await new Promise((resolve) => setTimeout(resolve, delayMs));
			}
		}
	}

	/**
	 * Remove the node's record. Throws while a record may exist and no DNS
	 * is configured to remove it: the caller keeps the node's address until
	 * it can be removed.
	 */
	async forget(node: NamedNode): Promise<void> {
		if (!(node.hostname && node.dnsRecord)) {
			return;
		}
		if (!this.dns) {
			throw new Error(
				`The DNS record of ${node.hostname} cannot be removed: ${NODE_HTTPS_ENV.cloudflareToken} and ${NODE_HTTPS_ENV.cloudflareZoneId} are not set. The node's address is kept until they are (or the record is deleted by hand and the node released again)`
			);
		}
		await this.dns.remove(node.hostname);
		await Node.updateOne(
			{ _id: node._id },
			{ $set: { dnsRecord: false } }
		).exec();
	}
}
