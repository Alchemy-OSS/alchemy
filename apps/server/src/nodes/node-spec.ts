import { gameFirewallRules } from "@alchemy/infra/game-firewall-rules";
import { NO_NETWORK_EXTRAS } from "@alchemy/infra/game-network";
import { GAMES, type GameId } from "@alchemy/shared/games";
import type { NodeKind, NodePort } from "@alchemy/shared/nodes";

import { sftpActive } from "../lib/runtime-config";
import type { DriverServer } from "../provisioner/drivers/types";

/**
 * What a cloud driver needs to know about a node, whatever it runs: its
 * id (the agent dials as it), its kind, its inbound ports and its size.
 * A game server's game-only fields (game, extra ports, SFTP) are mapped to
 * this here, once; a Ryu node's spec comes straight from its request.
 */
export interface NodeSpec {
	id: string;
	kind: NodeKind;
	ports: NodePort[];
	size: string;
}

/**
 * A game server as a node: the game's public ports, its extra ports and
 * SFTP when the agent runs it (the same rules as its Hetzner Firewall,
 * `gameFirewallRules`), without SSH (nothing deploys over SSH on Azure)
 * and without ICMP (every node allows it, see `nsgRules`).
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
	return { id: server._id.toString(), kind: "game_server", ports, size };
}
