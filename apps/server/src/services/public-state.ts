import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { PublicServerState } from "@alchemy/shared/public-status";

/** Public state of a server (online, starting, sleeping, waking, offline). */
export function publicState(server: GameServerDoc): PublicServerState {
	switch (server.status) {
		case "active":
			if (server.powerState === "running") {
				return "online";
			}
			return server.powerState === "starting" ||
				server.powerState === "installing"
				? "starting"
				: "offline";
		case "installing":
		case "provisioning":
		case "queued":
			return "starting";
		case "waking":
			return "waking";
		case "hibernated":
		case "hibernating":
		case "suspended":
			return "sleeping";
		default:
			return "offline";
	}
}
