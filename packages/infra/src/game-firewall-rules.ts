import type { GameDefinition } from "@alchemy/shared/games";
import { SFTP_PORT } from "@alchemy/shared/sftp";
import type { FirewallRule } from "alchemy/Hetzner";

import { type GameNetworkOptions, NO_NETWORK_EXTRAS } from "./game-network";

/**
 * Inbound rules of a game server: the game's public ports, the extra ports
 * (v4 F13), SFTP (v4 F9), ICMP and SSH. One definition for every place
 * that opens a game's ports: the per-server Hetzner Firewall
 * (./game-server.ts), the shared game Firewalls (./customer-base.ts) and
 * the Azure network security group of a game server node (apps/server
 * provisioner, which leaves SSH out).
 */

export const ANY_IPV4 = "0.0.0.0/0";
export const ANY_IPV6 = "::/0";

/** `protocol/port` keys of the game's public ports (what the shared Firewall opens). */
const gamePortKeys = (game: GameDefinition): Set<string> =>
	new Set(
		game.ports
			.filter((port) => port.public)
			.map((port) => `${port.protocol}/${port.port}`)
	);

/**
 * v5 B4: rules of the small per-server Firewall that sits next to the
 * game's shared one: only the extra ports (v4 F13) the shared Firewall
 * does not already open. SFTP (v4 F9) is open on every shared Firewall
 * (CustomerBase), so it never needs one. Empty = no per-server Firewall,
 * so Hetzner's account-wide limit of 50 Firewalls is only spent on
 * servers with extra ports.
 */
export const extrasFirewallRules = (
	game: GameDefinition,
	network: GameNetworkOptions
): FirewallRule[] => {
	const shared = gamePortKeys(game);
	shared.add(`tcp/${SFTP_PORT}`);
	return gameFirewallRules(game, [], network).filter(
		(rule) =>
			rule.protocol !== "icmp" &&
			rule.port !== "22" &&
			!shared.has(`${rule.protocol}/${rule.port}`)
	);
};

/**
 * Inbound rules: the game's public ports, the extra ports (v4 F13), SFTP
 * when enabled (v4 F9), ICMP, and SSH for deploys/operators.
 */
export const gameFirewallRules = (
	game: GameDefinition,
	sshAllowedCidrs: string[],
	network: GameNetworkOptions = NO_NETWORK_EXTRAS
): FirewallRule[] => {
	const anywhere = [ANY_IPV4, ANY_IPV6];
	const seen = new Set<string>();
	const rules: FirewallRule[] = [];
	for (const port of game.ports) {
		const key = `${port.protocol}/${port.port}`;
		if (!port.public || seen.has(key)) {
			continue;
		}
		seen.add(key);
		rules.push({
			description: `${game.shortName} ${port.name}`.slice(0, 255),
			direction: "in",
			port: String(port.port),
			protocol: port.protocol,
			sourceIps: anywhere,
		});
	}
	for (const extra of network.extraPorts) {
		const key = `${extra.protocol}/${extra.port}`;
		if (seen.has(key)) {
			continue;
		}
		seen.add(key);
		rules.push({
			description: `extra port ${key}`,
			direction: "in",
			port: String(extra.port),
			protocol: extra.protocol,
			sourceIps: anywhere,
		});
	}
	if (network.sftpEnabled && !seen.has(`tcp/${SFTP_PORT}`)) {
		seen.add(`tcp/${SFTP_PORT}`);
		rules.push({
			description: "SFTP (agent, password auth via the control plane)",
			direction: "in",
			port: String(SFTP_PORT),
			protocol: "tcp",
			sourceIps: anywhere,
		});
	}
	rules.push({
		description: "ICMP (ping, PMTU)",
		direction: "in",
		protocol: "icmp",
		sourceIps: anywhere,
	});
	// Alchemy deploys and updates the agent unit over SSH (root + the
	// Server's Alchemy-managed deploy key), so tcp/22 must be reachable from
	// the control plane whether or not operator keys (GS_SSH_KEYS) are set.
	// Password auth is disabled; restrict sources with GS_SSH_ALLOWED_CIDRS.
	rules.push({
		description: "SSH (alchemy deploys, operator break-glass)",
		direction: "in",
		port: "22",
		protocol: "tcp",
		sourceIps: sshAllowedCidrs,
	});
	return rules;
};
