import { gameFirewallRules } from "@alchemy/infra/game-firewall-rules";
import { NO_NETWORK_EXTRAS } from "@alchemy/infra/game-network";
import {
	closedToPlayers,
	type ServerInbound,
} from "@alchemy/shared/admin-servers";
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
	/**
	 * The node needs its own security group also under
	 * `AZURE_NODE_NSG=subnet`: the subnet's is shared, so it cannot close
	 * (or reopen) the ports of one server.
	 */
	ownNsg?: boolean;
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
	/**
	 * Issue #99: create the VM on Azure Spot capacity (priority Spot,
	 * deallocated on eviction, never above the pay-as-you-go price).
	 * Absent: regular capacity.
	 */
	spot?: boolean;
	/** Caller tags copied onto every resource (next to Alchemy's own). */
	tags: Readonly<Record<string, string>>;
}

/** The open ports of a node for its job log: "3 open ports". */
export function openPortsText(spec: {
	ports: readonly NodePort[];
	sources: readonly string[];
}): string {
	return spec.sources.length === 0
		? "no open ports (closed to players)"
		: `${spec.ports.length} open ports`;
}

/**
 * A game server as a node: the game's public ports, its extra ports and
 * SFTP when the agent runs it (the same rules as its Hetzner Firewall,
 * `gameFirewallRules`), open to players on the internet, without SSH
 * (nothing deploys over SSH on Azure) and without ICMP. A complimentary
 * server closed to players keeps its port list but names no source, so no
 * driver opens any.
 */
export function gameServerNodeSpec(
	server: Pick<
		DriverServer,
		| "_id"
		| "agent"
		| "complimentary"
		| "extraPorts"
		| "gameId"
		| "sftpEnabled"
		| "trial"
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
		ownNsg: Boolean(server.complimentary?.inbound),
		ports,
		publicIp: true,
		size,
		sources: closedToPlayers(server) ? [] : [INTERNET_SOURCE],
		tags: {},
	};
}

/**
 * What a driver reports after it applied a server's ports: the `inbound` of
 * the server it was given (the owner may have switched it again since).
 */
export const appliedInbound = (server: {
	complimentary?: { inbound?: ServerInbound } | null;
}): { inbound?: ServerInbound } => {
	const inbound = server.complimentary?.inbound;
	return inbound ? { inbound } : {};
};
