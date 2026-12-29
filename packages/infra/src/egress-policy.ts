/**
 * Container egress policy of game VMs (v3 H4, v6 H1): the
 * `/usr/local/sbin/alchemy-egress` script, its env file and the first-boot
 * section that installs both with their systemd units. Split out of
 * ./cloud-init.ts; the rendered bytes are unchanged.
 */

import {
	EGRESS_ENV_PATH,
	SNAT_CHAIN,
	SNAT_ENV_KEY,
} from "@alchemy/shared/fleet";
import { NODE_WORKLOAD_BRIDGE } from "@alchemy/shared/nodes";
import {
	GAME_NETWORK_BRIDGE_INTERFACE,
	GAME_NETWORK_NAME,
	GAME_NETWORK_SUBNET,
} from "@alchemy/shared/protocol";

/** A dotted IPv4 address (each octet 1 to 3 digits). */
export const IPV4_ADDRESS = /^(?:\d{1,3}\.){3}\d{1,3}$/;

/**
 * User-defined Docker network for game containers (v3 H2/H4). Created by
 * `alchemy-egress` if missing (bridge `alchemy0`, inter-container traffic
 * off); the egress rules follow whatever bridge the network actually uses.
 */
export const GAME_DOCKER_NETWORK = GAME_NETWORK_NAME;
export const GAME_DOCKER_BRIDGE = GAME_NETWORK_BRIDGE_INTERFACE;
export const GAME_DOCKER_SUBNET = GAME_NETWORK_SUBNET;
/** Hetzner metadata service and other link-local addresses. */
const LINK_LOCAL_V4 = "169.254.0.0/16";
/**
 * Azure's host address. It hands a VM its goal state and the settings of its
 * extensions over plain HTTP, so only the VM itself may ask. DNS (port 53 of
 * the same address) stays open: containers resolve names with it.
 */
export const AZURE_HOST_IPV4 = "168.63.129.16";
export const AZURE_HOST_PORTS = [80, 32_526] as const;
/** Outbound SMTP ports dropped unless `GS_ALLOW_SMTP=1`. */
export const SMTP_PORTS = [25, 465, 587] as const;
/** New outbound connections per container source address (rate/burst). */
export const EGRESS_NEW_CONNECTIONS_PER_SECOND = 200;
export const EGRESS_NEW_CONNECTIONS_BURST = 1000;
export const EGRESS_SCRIPT_PATH = "/usr/local/sbin/alchemy-egress";
/** Packages the egress section installs (also baked into the golden image). */
export const EGRESS_PACKAGES = ["iptables"] as const;

export interface EgressOptions {
	/** `GS_ALLOW_SMTP=1`: let the container open outbound SMTP connections. */
	readonly allowSmtp?: boolean;
	/** v6 H1: Floating IPv4 that game egress is source-NATed to (Static IP only). */
	readonly snatIpv4?: string;
}

/**
 * `/usr/local/sbin/alchemy-egress` (v3 H4): the container egress policy,
 * applied with iptables (nf_tables backend on Ubuntu 24.04, the same
 * backend Docker uses) to traffic entering from the container bridges
 * (`docker0`, the `alchemy` network's bridge and, on a Ryu node, the
 * workload network's bridge `alchemynode0`, which its agent creates):
 *
 * - forwarded (DOCKER-USER): drop link-local destinations (169.254.0.0/16,
 *   the metadata service with the VM's user data), drop Azure's host
 *   service ({@link AZURE_HOST_IPV4}), drop SMTP unless allowed, and drop
 *   new connections above 200/s (burst 1000) per source;
 * - to the host itself (INPUT): only replies to connections the host
 *   opened (agent RCON, Docker's port proxy). This covers the bridge
 *   gateway, the public IPv4/IPv6, the Floating IP and sshd.
 *
 * With {@link SNAT_ENV_KEY} in {@link EGRESS_ENV_PATH} (v6 H1, Static IP
 * only) it also source-NATs game egress (`-s` the game subnet, `! -d` it)
 * to the Floating IP in the `nat` chain {@link SNAT_CHAIN}, jumped from the
 * first POSTROUTING rule so it wins over Docker's MASQUERADE; without the
 * key it removes the chain and the jump. SNAT needs the Floating IP on an
 * interface (cloud-init adds it first); when it is not, or the rule fails,
 * SNAT stays off, the exit status is unaffected and the agent reports
 * `snat: "missing"`.
 *
 * Drops are logged (rate-limited, prefix `alchemy-egress drop:`).
 * Idempotent: every run rebuilds its own chains in one atomic
 * `iptables-restore --noflush` transaction and adds each jump once. Exits
 * non-zero unless the IPv4 rules and the game bridge's DOCKER-USER jump are
 * in place; the agent launcher (apps/agent/src/service.ts) starts this unit
 * and refuses to run the agent until it succeeds.
 */
export const egressScript = (): string => `#!/bin/bash
# Container egress policy (v3 H4). Idempotent; run at boot and every 5 min
# by alchemy-egress.timer. From ${EGRESS_ENV_PATH}: ALCHEMY_ALLOW_SMTP=1 allows
# outbound SMTP; ${SNAT_ENV_KEY}=<Floating IPv4> source-NATs game egress to it.
set -uo pipefail
ALLOW_SMTP="\${ALCHEMY_ALLOW_SMTP:-0}"
NETWORK=${GAME_DOCKER_NETWORK}
log() { echo "[alchemy-egress] $*"; }

for _ in $(seq 1 60); do
  docker info >/dev/null 2>&1 && break
  sleep 2
done

if ! docker network inspect "$NETWORK" >/dev/null 2>&1; then
  docker network create --driver bridge --subnet ${GAME_DOCKER_SUBNET} \\
    -o com.docker.network.bridge.name=${GAME_DOCKER_BRIDGE} \\
    -o com.docker.network.bridge.enable_icc=false "$NETWORK" >/dev/null \\
    || log "could not create the $NETWORK network"
fi
BRIDGE="$(docker network inspect -f '{{index .Options "com.docker.network.bridge.name"}}' "$NETWORK" 2>/dev/null || true)"
if [ -z "$BRIDGE" ] || [ "$BRIDGE" = "<no value>" ]; then
  ID="$(docker network inspect -f '{{.Id}}' "$NETWORK" 2>/dev/null || true)"
  BRIDGE="\${ID:+br-\${ID:0:12}}"
fi
IFACES="docker0 \${BRIDGE:-} ${NODE_WORKLOAD_BRIDGE}"

apply() {
  local ipt="$1" link_local="$2" iface
  local -a w=("$ipt" -w)
  local ll_rule="" azure_rule="" smtp_rule=""
  if [ -n "$link_local" ]; then
    ll_rule="-A ALCHEMY-EGRESS -d $link_local -j ALCHEMY-DROP"
    azure_rule="-A ALCHEMY-EGRESS -d ${AZURE_HOST_IPV4} -p tcp -m multiport --dports ${AZURE_HOST_PORTS.join(",")} -j ALCHEMY-DROP"
  fi
  if [ "$ALLOW_SMTP" != "1" ]; then
    smtp_rule="-A ALCHEMY-EGRESS -p tcp -m multiport --dports ${SMTP_PORTS.join(",")} -j ALCHEMY-DROP"
  fi
  # One atomic transaction: with --noflush each ":CHAIN - [0:0]" line
  # creates or flushes only that chain, and the refill commits together with
  # the flush, so the DOCKER-USER / INPUT jumps never meet an empty chain.
  # On error nothing is committed and the previous rules stay in place.
  "\${ipt}-restore" -w --noflush <<RULES || return 1
*filter
:ALCHEMY-DROP - [0:0]
:ALCHEMY-EGRESS - [0:0]
:ALCHEMY-HOST - [0:0]
-A ALCHEMY-DROP -m limit --limit 6/min --limit-burst 20 -j LOG --log-prefix "alchemy-egress drop: " --log-level 4
-A ALCHEMY-DROP -j DROP
-A ALCHEMY-EGRESS -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
\${ll_rule}
\${azure_rule}
\${smtp_rule}
-A ALCHEMY-EGRESS -m conntrack --ctstate NEW -m hashlimit --hashlimit-name alchemy-egress --hashlimit-mode srcip --hashlimit-above ${EGRESS_NEW_CONNECTIONS_PER_SECOND}/second --hashlimit-burst ${EGRESS_NEW_CONNECTIONS_BURST} -j ALCHEMY-DROP
-A ALCHEMY-EGRESS -j RETURN
-A ALCHEMY-HOST -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
-A ALCHEMY-HOST -j ALCHEMY-DROP
COMMIT
RULES

  local forward=1
  if ! "\${w[@]}" -nL DOCKER-USER >/dev/null 2>&1; then
    forward=0
    log "$ipt: no DOCKER-USER chain (Docker not managing $ipt); host rules only"
  fi
  for iface in $IFACES; do
    if [ "$forward" = "1" ]; then
      "\${w[@]}" -C DOCKER-USER -i "$iface" -j ALCHEMY-EGRESS 2>/dev/null \\
        || "\${w[@]}" -I DOCKER-USER 1 -i "$iface" -j ALCHEMY-EGRESS
    fi
    "\${w[@]}" -C INPUT -i "$iface" -j ALCHEMY-HOST 2>/dev/null \\
      || "\${w[@]}" -I INPUT 1 -i "$iface" -j ALCHEMY-HOST
  done
}

status=0
apply iptables ${LINK_LOCAL_V4} || status=1
# The agent launcher starts this unit and refuses to run the agent unless it
# exits 0, so a game container never runs without the policy on its bridge.
if [ -z "\${BRIDGE:-}" ]; then
  log "game bridge for $NETWORK unknown; policy not attached to it"
  status=1
elif ! iptables -w -C DOCKER-USER -i "$BRIDGE" -j ALCHEMY-EGRESS 2>/dev/null; then
  log "DOCKER-USER jump for $BRIDGE missing"
  status=1
fi
if command -v ip6tables >/dev/null 2>&1; then
  apply ip6tables "" || log "ip6tables rules failed"
fi

# v6 H1: source NAT of game egress to the Floating IP, so Steam and master
# servers see the stable address instead of the VM's own IPv4. The chain is
# jumped from the first POSTROUTING rule, ahead of Docker's MASQUERADE.
# Without ${SNAT_ENV_KEY} (no Static IP) the chain and its jump are removed.
# A failure here never blocks the agent: it reports SNAT as "missing".
snat_jump_count() {
  iptables -w -t nat -S POSTROUTING 2>/dev/null | grep -cxF -- "-A POSTROUTING -j ${SNAT_CHAIN}" || true
}

remove_snat() {
  local n
  for n in $(seq 1 "$(snat_jump_count)"); do
    iptables -w -t nat -D POSTROUTING -j ${SNAT_CHAIN} 2>/dev/null || break
  done
  # Empty the chain in a restore transaction (like the filter chains), then
  # delete it.
  if iptables -w -t nat -nL ${SNAT_CHAIN} >/dev/null 2>&1; then
    printf '*nat\\n:%s - [0:0]\\nCOMMIT\\n' ${SNAT_CHAIN} | iptables-restore -w --noflush \\
      && iptables -w -t nat -X ${SNAT_CHAIN}
  fi
}

apply_snat() {
  local ip="$1"
  if ! [[ "$ip" =~ ^([0-9]{1,3}\\.){3}[0-9]{1,3}$ ]]; then
    log "${SNAT_ENV_KEY}='$ip' is not an IPv4 address; SNAT not installed"
    return 1
  fi
  if ! ip -4 -o addr show 2>/dev/null | grep -qF " $ip/"; then
    log "floating IP $ip is not on any interface; SNAT not installed"
    remove_snat
    return 1
  fi
  iptables-restore -w --noflush <<RULES || return 1
*nat
:${SNAT_CHAIN} - [0:0]
-A ${SNAT_CHAIN} -s ${GAME_DOCKER_SUBNET} ! -d ${GAME_DOCKER_SUBNET} -j SNAT --to-source $ip
COMMIT
RULES
  # Exactly one jump, and it must be the first POSTROUTING rule.
  local first
  first="$(iptables -w -t nat -S POSTROUTING 2>/dev/null | sed -n 2p)"
  if [ "$first" != "-A POSTROUTING -j ${SNAT_CHAIN}" ] || [ "$(snat_jump_count)" != "1" ]; then
    local n
    for n in $(seq 1 "$(snat_jump_count)"); do
      iptables -w -t nat -D POSTROUTING -j ${SNAT_CHAIN} 2>/dev/null || break
    done
    iptables -w -t nat -I POSTROUTING 1 -j ${SNAT_CHAIN} || return 1
  fi
}

SNAT_IPV4="\${${SNAT_ENV_KEY}:-}"
if [ -n "$SNAT_IPV4" ]; then
  if apply_snat "$SNAT_IPV4"; then
    snat="to $SNAT_IPV4"
  else
    snat="failed"
  fi
else
  remove_snat
  snat="off"
fi
log "applied (bridges: $IFACES, smtp: $([ "$ALLOW_SMTP" = "1" ] && echo allowed || echo blocked), snat: $snat)"
exit "$status"
`;

/**
 * `/etc/alchemy/egress.env` ({@link EGRESS_ENV_PATH}): the SMTP switch and,
 * with a Static IP (v6 H1), {@link SNAT_ENV_KEY} = the Floating IPv4.
 */
export const egressEnv = (options: EgressOptions): Record<string, string> => {
	const env: Record<string, string> = {
		ALCHEMY_ALLOW_SMTP: options.allowSmtp ? "1" : "0",
	};
	if (options.snatIpv4 !== undefined) {
		if (!IPV4_ADDRESS.test(options.snatIpv4)) {
			throw new Error(`Invalid SNAT IPv4 "${options.snatIpv4}"`);
		}
		env[SNAT_ENV_KEY] = options.snatIpv4;
	}
	return env;
};

export const egressSection = (options: EgressOptions): string => `
# Container egress policy (v3 H4): metadata service, host addresses, SMTP,
# per-source connection rate, and (v6 H1) SNAT to the Floating IP.
# Re-applied every 5 minutes.
apt_install ${EGRESS_PACKAGES.join(" ")}
mkdir -p ${EGRESS_ENV_PATH.slice(0, EGRESS_ENV_PATH.lastIndexOf("/"))}
cat > ${EGRESS_ENV_PATH} <<'EGRESSENV'
${Object.entries(egressEnv(options))
	.map(([key, value]) => `${key}=${value}`)
	.join("\n")}
EGRESSENV
cat > ${EGRESS_SCRIPT_PATH} <<'EGRESS'
${egressScript()}EGRESS
chmod 755 ${EGRESS_SCRIPT_PATH}
cat > /etc/systemd/system/alchemy-egress.service <<'UNIT'
[Unit]
Description=Alchemy Game Cloud container egress policy
After=docker.service
Wants=docker.service

[Service]
Type=oneshot
EnvironmentFile=-${EGRESS_ENV_PATH}
ExecStart=${EGRESS_SCRIPT_PATH}

[Install]
WantedBy=multi-user.target
UNIT
cat > /etc/systemd/system/alchemy-egress.timer <<'UNIT'
[Unit]
Description=Re-apply the Alchemy Game Cloud container egress policy

[Timer]
OnBootSec=1min
OnUnitActiveSec=5min

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable alchemy-egress.service alchemy-egress.timer >/dev/null 2>&1 || true
systemctl start alchemy-egress.service || log "egress policy failed to apply"
systemctl start alchemy-egress.timer || true
`;
