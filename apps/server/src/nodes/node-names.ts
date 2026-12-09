import { Node, type NodeLean } from "@alchemy/db/models/node.model";

import { NODE_HTTPS_ENV } from "../config-node-https";
import type { NodeDns } from "./node-https";

type NamedNode = Pick<NodeLean, "_id" | "dnsRecord" | "hostname">;

/**
 * The DNS record of a named node, kept in step with its address. A record
 * is written once the node's VM has its address (create and every start)
 * and removed before that address goes back to its cloud, so a name of
 * ours never points at an address somebody else can get. The node
 * remembers that it may have a record (`dnsRecord`) before the first
 * write, so a record whose answer was lost is still removed at release.
 * Without a DNS of the control plane's (the operator's own wildcard
 * record) nothing is written and nothing is remembered.
 */
export class NodeNames {
	private readonly dns: NodeDns | null;

	constructor(dns: NodeDns | null) {
		this.dns = dns;
	}

	/** Point the node's name at `ipv4`. Idempotent. */
	async point(node: NamedNode, ipv4: string | null): Promise<void> {
		if (!(node.hostname && this.dns)) {
			return;
		}
		if (ipv4 === null) {
			throw new Error(
				`${node.hostname} cannot be named: the node has no public IPv4`
			);
		}
		if (!node.dnsRecord) {
			await Node.updateOne(
				{ _id: node._id },
				{ $set: { dnsRecord: true } }
			).exec();
		}
		await this.dns.upsert(node.hostname, ipv4);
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
