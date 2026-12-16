import type { NodeSpec } from "./node-spec";

/**
 * The rules of a node's own network security group (`AZURE_NODE_NSG=node`;
 * by default the driver makes no NSG and the subnet's decides). Nothing is open by
 * default: Azure's own default rules deny inbound traffic from the
 * internet, and the node's NSG adds an allow rule only for a port the
 * node names AND a source the config names (`NodeSpec.sources`: the
 * gateway CIDRs of `AZURE_NODE_INBOUND_SOURCES` for a Ryu node, the
 * `Internet` service tag for a game server's player ports), plus TCP 443
 * for a node with an HTTPS name, from `NODE_HTTPS_SOURCES`. No SSH, no
 * ICMP. Outbound mail ports are denied on every node (Infra's abuse caps,
 * 8 Dec 2026: Azure blocks 25 on sponsorship subscriptions, 465 and 587
 * are ours to block). A game server also denies the rest of its virtual
 * network: Azure's default rules let every machine there in on any port.
 */

/** Azure service tag of "anywhere on the internet" (game server player ports). */
export const INTERNET_SOURCE = "Internet";
/** First inbound allow rule priority (Azure: 100 to 4096, lower wins). */
const FIRST_RULE_PRIORITY = 1000;
const RULE_PRIORITY_STEP = 10;
/** The HTTPS front's allow rule sits before the port rules. */
const HTTPS_RULE_PRIORITY = 900;
/** Azure service tag of the node's virtual network and the networks joined to it. */
const VNET_SOURCE = "VirtualNetwork";
/** The last priority a rule can have: after every allow, before Azure's defaults. */
const LAST_RULE_PRIORITY = 4096;
/** Outbound mail denies come first, before Azure's default allow-internet. */
const FIRST_OUTBOUND_PRIORITY = 100;
/** SMTP, SMTPS and submission: no mail leaves a node. */
export const BLOCKED_OUTBOUND_TCP_PORTS = [25, 465, 587] as const;

export interface NsgRule {
	name: string;
	properties: Record<string, unknown>;
}

type RuleSpec = Pick<NodeSpec, "https" | "kind" | "ports" | "sources">;

/** `sourceAddressPrefix` for one source, `sourceAddressPrefixes` for several. */
const sourceOf = (sources: readonly string[]) =>
	sources.length === 1
		? { sourceAddressPrefix: sources[0] }
		: { sourceAddressPrefixes: [...sources] };

/**
 * The allow rule of the node's HTTPS front (TCP 443, `NODE_HTTPS_SOURCES`):
 * its own sources, not the gateway's, and before the port rules.
 */
function httpsRule(spec: RuleSpec): NsgRule[] {
	const { https } = spec;
	if (!https || https.sources.length === 0) {
		return [];
	}
	return [
		{
			name: `in-https-${https.port}`,
			properties: {
				access: "Allow",
				destinationAddressPrefix: "*",
				destinationPortRange: String(https.port),
				direction: "Inbound",
				priority: HTTPS_RULE_PRIORITY,
				protocol: "Tcp",
				sourcePortRange: "*",
				...sourceOf(https.sources),
			},
		},
	];
}

/** The inbound allow rules: one per distinct port, only when sources are named. */
function inboundRules(spec: RuleSpec): NsgRule[] {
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
	const source = sourceOf(spec.sources);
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

/**
 * A game server takes no traffic from inside the virtual network, so a
 * server closed to players is closed to the machines beside it as well. The
 * other kinds keep Azure's default: what runs on them may use it.
 */
function vnetRule(spec: RuleSpec): NsgRule[] {
	if (spec.kind !== "game_server") {
		return [];
	}
	return [
		{
			name: "in-deny-vnet",
			properties: {
				access: "Deny",
				destinationAddressPrefix: "*",
				destinationPortRange: "*",
				direction: "Inbound",
				priority: LAST_RULE_PRIORITY,
				protocol: "*",
				sourceAddressPrefix: VNET_SOURCE,
				sourcePortRange: "*",
			},
		},
	];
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
export function nsgRules(spec: RuleSpec): NsgRule[] {
	return [
		...httpsRule(spec),
		...inboundRules(spec),
		...vnetRule(spec),
		...outboundRules(),
	];
}
