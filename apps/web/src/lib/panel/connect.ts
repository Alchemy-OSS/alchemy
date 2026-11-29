import type { GameServerDto } from "@alchemy/shared/api";
import { GAMES, type GameId } from "@alchemy/shared/games";

import { splitHostPort } from "./game-helpers";

/**
 * Connect card model (v4 U8): the address players type, without the
 * default port, Bedrock's separate address/port fields and the Source
 * `connect` command. Other games show the plain address with the join hint
 * of their definition.
 */

const DEFAULT_PORTS: Partial<Record<GameId, string>> = {
	"minecraft-bedrock": "19132",
	"minecraft-java": "25565",
};

export type ConnectView =
	| { kind: "pending" }
	| {
			kind: "address";
			/** What to show big and copy (port dropped when it is the default). */
			address: string;
			/** Full `host:port`, kept for tooltips. */
			full: string;
	  }
	| { kind: "fields"; host: string; port: string }
	| {
			kind: "command";
			address: string;
			command: string;
			joinUrl: string;
	  };

/** Drop `:port` when it is the game's default (`play.example.com:25565` -> `play.example.com`). */
export function stripDefaultPort(address: string, gameId: GameId): string {
	const fallback = DEFAULT_PORTS[gameId];
	const [host, port] = splitHostPort(address);
	if (port && port === fallback) {
		return host.includes(":") ? `[${host}]` : host;
	}
	return address;
}

export function connectView(
	server: Pick<GameServerDto, "connectAddress" | "gameId">
): ConnectView {
	const address = server.connectAddress;
	if (!address) {
		return { kind: "pending" };
	}
	switch (GAMES[server.gameId].family) {
		case "minecraft-bedrock": {
			const [host, port] = splitHostPort(address);
			return {
				host,
				kind: "fields",
				port: port ?? DEFAULT_PORTS["minecraft-bedrock"] ?? "19132",
			};
		}
		case "source":
			return {
				address,
				command: `connect ${address}`,
				joinUrl: `steam://connect/${address}`,
				kind: "command",
			};
		default:
			return {
				address: stripDefaultPort(address, server.gameId),
				full: address,
				kind: "address",
			};
	}
}

/** Short how-to line under the address. */
export function connectHint(gameId: GameId): string {
	const game = GAMES[gameId];
	switch (game.family) {
		case "minecraft-java":
			return "Multiplayer → Add Server, then paste the address.";
		case "minecraft-bedrock":
			return "Play → Servers → Add Server, then enter the address and port.";
		case "source":
			return `Open the ${game.shortName} console (~) and paste the command.`;
		default:
			return game.joinHint ?? `Join ${game.shortName} with the address above.`;
	}
}
