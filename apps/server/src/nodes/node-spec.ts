import { gameFirewallRules } from "@alchemy/infra/game-firewall-rules";
import { NO_NETWORK_EXTRAS } from "@alchemy/infra/game-network";
import { GAMES, type GameId } from "@alchemy/shared/games";
import type { NodeKind, NodePort } from "@alchemy/shared/nodes";

import { sftpActive } from "../lib/runtime-config";
import type { DriverServer } from "../provisioner/drivers/types";
import type { HttpsInbound } from "./node-https";
import { INTERNET_SOURCE } from "./nsg-rules";

/**
 * What a cloud driver needs to know about a node, whatever it runs: its
 * id (the agent dials as it), its kind, its inbound ports, who may reach
 * them and its size. A game server's game-only fields (game, extra ports,
 * SFTP) are mapped to this here, once; a Ryu node's spec is its request
 * plus the config's gateway sources.
 */
export interface NodeSpec {
	/** OS disk size in GiB; absent: the provider's default (Azure `OS_DISK_GB`). */
	diskGb?: number;
	/** The HTTPS front's port and who may reach it; absent or null: none. */
	https?: HttpsInbound | null;
	id: string;
	kind: NodeKind;
	ports: NodePort[];
	/** Whether the node gets its own public IPv4 (game servers always do). */
	publicIp: boolean;
	/** Region of the node; absent: the provider's default. */
	region?: string;
	size: string;
	/**
	 * Sources the ports are open to (IPv4 CIDRs or an Azure service tag);
	 * empty: no inbound rule at all.
	 */
	sources: readonly string[];
	/** Caller tags copied onto every resource (next to Alchemy's own). */
	tags: Readonly<Record<string, string>>;
}

/**
 * A game server as a node: the game's public ports, its extra ports and
 * SFTP when the agent runs it (the same rules as its Hetzner Firewall,
 * `gameFirewallRules`), open to players on the internet, without SSH
 * (nothing deploys over SSH on Azure) and without ICMP.
 */
export function gameServerNodeSpec(
	server: Pick<
		DriverServer,
		"_id" | "agent" | "extraPorts" | "gameId" | "sftpEnabled" | "trial"
	>,
	size: string
): NodeSpec {
	const game = GAMES[server.gameId as GameId];
	if (!game) {
		throw new Error(`Unknown game "${server.gameId}"`);
	}
	const rules = gameFirewallRules(game, [], {
		...NO_NETWORK_EXTRAS,
		extraPorts: server.extraPorts ?? [],
		sftpEnabled: sftpActive(server, server.agent?.features),
	});
	const ports: NodePort[] = [];
	for (const rule of rules) {
		if (
			(rule.protocol === "tcp" || rule.protocol === "udp") &&
			rule.port !== undefined &&
			rule.port !== "22"
		) {
			ports.push({ port: Number(rule.port), protocol: rule.protocol });
		}
	}
	return {
		id: server._id.toString(),
		kind: "game_server",
		ports,
		publicIp: true,
		size,
		sources: [INTERNET_SOURCE],
		tags: {},
	};
}
