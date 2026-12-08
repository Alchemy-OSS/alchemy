import type { NodeSpec } from "./node-spec";

/**
 * The network security group rules of a node. Nothing is open by
 * default: Azure's own default rules deny inbound traffic from the
 * internet, and the node's NSG adds an allow rule only for a port the
 * node names AND a source the config names (`NodeSpec.sources`: the
 * gateway CIDRs of `AZURE_NODE_INBOUND_SOURCES` for a Ryu node, the
 * `Internet` service tag for a game server's player ports). No SSH, no
 * ICMP. Outbound mail ports are denied on every node (Infra's abuse caps,
 * 8 Dec 2026: Azure blocks 25 on sponsorship subscriptions, 465 and 587
 * are ours to block).
 */

/** Azure service tag of "anywhere on the internet" (game server player ports). */
export const INTERNET_SOURCE = "Internet";
/** First inbound allow rule priority (Azure: 100 to 4096, lower wins). */
const FIRST_RULE_PRIORITY = 1000;
const RULE_PRIORITY_STEP = 10;
/** Outbound mail denies come first, before Azure's default allow-internet. */
const FIRST_OUTBOUND_PRIORITY = 100;
/** SMTP, SMTPS and submission: no mail leaves a node. */
export const BLOCKED_OUTBOUND_TCP_PORTS = [25, 465, 587] as const;

export interface NsgRule {
	name: string;
	properties: Record<string, unknown>;
}

/** The inbound allow rules: one per distinct port, only when sources are named. */
function inboundRules(spec: Pick<NodeSpec, "ports" | "sources">): NsgRule[] {
	if (spec.sources.length === 0) {
		return [];
	}
	const seen = new Set<string>();
	const ports = spec.ports.filter((port) => {
		const key = `${port.protocol}/${port.port}`;
		const fresh = !seen.has(key);
		seen.add(key);
		return fresh;
	});
	const source =
		spec.sources.length === 1
			? { sourceAddressPrefix: spec.sources[0] }
			: { sourceAddressPrefixes: [...spec.sources] };
	return ports.map((port, index) => ({
		name: `in-${port.protocol}-${port.port}`,
		properties: {
			access: "Allow",
			destinationAddressPrefix: "*",
			destinationPortRange: String(port.port),
			direction: "Inbound",
			priority: FIRST_RULE_PRIORITY + index * RULE_PRIORITY_STEP,
			protocol: port.protocol === "tcp" ? "Tcp" : "Udp",
			sourcePortRange: "*",
			...source,
		},
	}));
}

/** The outbound denies of the mail ports. */
function outboundRules(): NsgRule[] {
	return BLOCKED_OUTBOUND_TCP_PORTS.map((port, index) => ({
		name: `out-deny-tcp-${port}`,
		properties: {
			access: "Deny",
			destinationAddressPrefix: INTERNET_SOURCE,
			destinationPortRange: String(port),
			direction: "Outbound",
			priority: FIRST_OUTBOUND_PRIORITY + index * RULE_PRIORITY_STEP,
			protocol: "Tcp",
			sourceAddressPrefix: "*",
			sourcePortRange: "*",
		},
	}));
}

/** Every rule of the node's NSG. */
export function nsgRules(spec: Pick<NodeSpec, "ports" | "sources">): NsgRule[] {
	return [...inboundRules(spec), ...outboundRules()];
}
