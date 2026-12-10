import { IPV4_CIDR } from "@alchemy/shared/nodes";

/**
 * Inbound filter of an OVH VM. The OVH Public Cloud project API has no
 * network firewall (Hetzner Firewalls, Azure NSGs), so the VM enforces its
 * own, with the same reach as those: inbound traffic on the public
 * interface is dropped unless it is a reply to the VM's own traffic, a
 * DHCP answer, IPv6 neighbor discovery, or one of the VM's ports from one
 * of its sources. No SSH and no ICMP echo: like the Azure and Hetzner
 * node rules, nothing opens a port the caller did not name.
 *
 * The rules are fixed when the VM is created (every start of an OVH node
 * or game server creates a new VM), written to
 * {@link OVH_INBOUND_SCRIPT_PATH} and applied at first boot, at every later
 * boot before Docker starts ({@link OVH_INBOUND_UNIT}, which Docker
 * requires) and before every start of the agent's unit. Both the host
 * (INPUT) and Docker's published ports (DOCKER-USER, after Docker's DNAT,
 * hence `--ctorigdstport`) jump to the one chain; the script makes
 * DOCKER-USER when Docker has not yet (Docker keeps an existing one and its
 * rules). The script fails (and so do Docker's and the agent's start) when
 * the rules or their jumps cannot be installed: a VM never runs a
 * container or its agent without its filter.
 */

/** The filter script on the VM. */
export const OVH_INBOUND_SCRIPT_PATH = "/usr/local/sbin/alchemy-inbound";
/** The unit that applies the filter at every boot, before Docker. */
export const OVH_INBOUND_UNIT = "alchemy-inbound.service";
/** The filter's chain, in the filter table of iptables and ip6tables. */
export const OVH_INBOUND_CHAIN = "ALCHEMY-INBOUND";
/** The IPv4 source that means everyone. */
export const EVERYONE_IPV4 = "0.0.0.0/0";
/**
 * ICMPv6 neighbor discovery (router solicitation and advertisement,
 * neighbor solicitation and advertisement): without it IPv6 does not work
 * at all. Accepted only with a hop limit of 255, so only from the link.
 */
const NDP_TYPES = [
	"router-solicitation",
	"router-advertisement",
	"neighbour-solicitation",
	"neighbour-advertisement",
] as const;

/** One inbound port and who may reach it. */
export interface OvhInboundRule {
	/**
	 * Open on IPv6 to everyone as well (a game server's player ports, as
	 * its Hetzner Firewall does). False: IPv4 only, from `sources`.
	 */
	ipv6Everyone: boolean;
	port: number;
	protocol: "tcp" | "udp";
	/** IPv4 addresses or CIDRs; {@link EVERYONE_IPV4} for everyone. */
	sources: readonly string[];
}

const assertRule = (rule: OvhInboundRule): void => {
	if (!Number.isInteger(rule.port) || rule.port < 1 || rule.port > 65_535) {
		throw new Error(`Refusing inbound port ${rule.port}`);
	}
	if (rule.protocol !== "tcp" && rule.protocol !== "udp") {
		throw new Error(`Refusing inbound protocol ${String(rule.protocol)}`);
	}
	for (const source of rule.sources) {
		if (!IPV4_CIDR.test(source)) {
			throw new Error(`Refusing inbound source "${source}"`);
		}
	}
	const everyone =
		rule.sources.length === 1 && rule.sources[0] === EVERYONE_IPV4;
	if (rule.ipv6Everyone && !everyone) {
		throw new Error(
			`Inbound port ${rule.port} is open to everyone on IPv6 but not on IPv4`
		);
	}
};

const allow = (rule: OvhInboundRule, source: string | null): string =>
	`-A ${OVH_INBOUND_CHAIN} -p ${rule.protocol} -m conntrack --ctorigdstport ${rule.port}${source ? ` -s ${source}` : ""} -j RETURN`;

/** The IPv4 rules of the chain, in order (the last one drops). */
export function ovhInboundRulesV4(rules: readonly OvhInboundRule[]): string[] {
	const lines = [
		`-A ${OVH_INBOUND_CHAIN} -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN`,
		`-A ${OVH_INBOUND_CHAIN} -p udp --sport 67 --dport 68 -j RETURN`,
	];
	for (const rule of rules) {
		assertRule(rule);
		for (const source of new Set(rule.sources)) {
			lines.push(allow(rule, source === EVERYONE_IPV4 ? null : source));
		}
	}
	lines.push(`-A ${OVH_INBOUND_CHAIN} -j DROP`);
	return lines;
}

/** The IPv6 rules: neighbor discovery, DHCPv6 and the ports open to everyone. */
export function ovhInboundRulesV6(rules: readonly OvhInboundRule[]): string[] {
	const lines = [
		`-A ${OVH_INBOUND_CHAIN} -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN`,
		...NDP_TYPES.map(
			(type) =>
				`-A ${OVH_INBOUND_CHAIN} -p ipv6-icmp --icmpv6-type ${type} -m hl --hl-eq 255 -j RETURN`
		),
		`-A ${OVH_INBOUND_CHAIN} -p udp --sport 547 --dport 546 -j RETURN`,
	];
	for (const rule of rules) {
		assertRule(rule);
		if (rule.ipv6Everyone) {
			lines.push(allow(rule, null));
		}
	}
	lines.push(`-A ${OVH_INBOUND_CHAIN} -j DROP`);
	return lines;
}

const restore = (tool: string, lines: readonly string[]): string => `
  ${tool}-restore -w --noflush <<'RULES' || return 1
*filter
:${OVH_INBOUND_CHAIN} - [0:0]
${lines.join("\n")}
COMMIT
RULES`;

/** The filter script (idempotent: the chain is refilled in one transaction). */
export const ovhInboundScript = (
	rules: readonly OvhInboundRule[]
): string => `#!/bin/bash
# Inbound filter of an OVH VM: default drop on the public interface.
set -uo pipefail
log() { echo "[alchemy-inbound] $*"; }

IFACE="$(ip -o -4 route show to default | awk '{print $5; exit}')"
if [ -z "$IFACE" ]; then
  log "no default route; the inbound filter is not applied"
  exit 1
fi
# Jumps from INPUT and from DOCKER-USER, made here when Docker has not
# started yet (at boot this runs before Docker, which keeps the chain).
attach() {
  local ipt="$1"
  "$ipt" -w -C INPUT -i "$IFACE" -j ${OVH_INBOUND_CHAIN} 2>/dev/null \\
    || "$ipt" -w -I INPUT 1 -i "$IFACE" -j ${OVH_INBOUND_CHAIN} \\
    || return 1
  "$ipt" -w -nL DOCKER-USER >/dev/null 2>&1 \\
    || "$ipt" -w -N DOCKER-USER \\
    || return 1
  "$ipt" -w -C DOCKER-USER -i "$IFACE" -j ${OVH_INBOUND_CHAIN} 2>/dev/null \\
    || "$ipt" -w -I DOCKER-USER 1 -i "$IFACE" -j ${OVH_INBOUND_CHAIN} \\
    || return 1
}

apply_v4() {${restore("iptables", ovhInboundRulesV4(rules))}
  attach iptables
}

apply_v6() {${restore("ip6tables", ovhInboundRulesV6(rules))}
  attach ip6tables
}

if ! apply_v4; then
  log "the IPv4 inbound filter failed"
  exit 1
fi
if ! apply_v6; then
  log "the IPv6 inbound filter failed"
  exit 1
fi
log "inbound filter applied on $IFACE"
`;

/**
 * The unit that applies the filter at every boot before Docker starts:
 * Docker requires it, so a boot whose filter fails starts no container.
 */
export const ovhInboundUnit = (): string => `[Unit]
Description=Alchemy inbound filter (OVH VM)
Wants=network-online.target
After=network-online.target
Before=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=${OVH_INBOUND_SCRIPT_PATH}

[Install]
RequiredBy=docker.service
WantedBy=multi-user.target
`;

/** Shell lines of the first-boot script that install and apply the filter. */
export const ovhInboundSection = (rules: readonly OvhInboundRule[]): string => `
# Inbound filter (OVH has no network firewall): applied now, at every boot
# before Docker, and again before every start of the agent.
cat > ${OVH_INBOUND_SCRIPT_PATH} <<'ALCHEMYINBOUND'
${ovhInboundScript(rules)}ALCHEMYINBOUND
chmod 755 ${OVH_INBOUND_SCRIPT_PATH}
if ! ${OVH_INBOUND_SCRIPT_PATH}; then
  log "the inbound filter did not apply; the agent is not installed"
  exit 1
fi
cat > /etc/systemd/system/${OVH_INBOUND_UNIT} <<'ALCHEMYINBOUNDUNIT'
${ovhInboundUnit()}ALCHEMYINBOUNDUNIT
systemctl daemon-reload
if ! systemctl enable ${OVH_INBOUND_UNIT}; then
  log "the inbound filter unit did not enable; the agent is not installed"
  exit 1
fi
`;
