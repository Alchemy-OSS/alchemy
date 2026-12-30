import type { GameServerDoc } from "@alchemy/db/models/game-server.model";

import { applyRuntimeConfig } from "../lib/apply-config";
import { ApiHttpError } from "../lib/errors";
import { RpcError, rpcTimeoutFor } from "../tunnel/rpc";
import type { AppDeps } from "../types";
import { setServerVariables } from "./game-ops";

type Deps = Pick<AppDeps, "config" | "hub" | "store">;

/** The agent may still be reinstalling after these, so the pack stays set. */
const NO_ANSWER = new Set<string>(["agent_offline", "timeout"]);

/**
 * Push the settings to the agent. Open panels get no message about a
 * failure ("Changes apply on next start" is wrong here): the install
 * answers with its own error.
 */
function pushConfig(deps: Deps, server: GameServerDoc): Promise<boolean> {
	return applyRuntimeConfig(
		{
			bus: { publish: () => undefined },
			config: deps.config,
			hub: deps.hub,
		},
		server,
		{ restart: false }
	);
}

/**
 * Set the pack's variables and reinstall the game (#290). The agent
 * reinstalls with the settings it has, so nothing is reinstalled or wiped
 * before it took the new ones. When it refuses the settings or the
 * reinstall, `server`'s own variables are put back: a pack the user saw
 * fail must not be installed by the next start.
 */
export async function installModpack(
	deps: Deps,
	server: GameServerDoc,
	input: { variables: Record<string, string>; wipeData: boolean }
): Promise<void> {
	const serverId = server._id.toString();
	const restore = async () => {
		// `server` still holds the variables from before the install.
		await pushConfig(deps, await setServerVariables(deps, server, {}));
	};
	const updated = await setServerVariables(deps, server, input.variables);
	if (!(await pushConfig(deps, updated))) {
		await restore();
		throw new ApiHttpError(
			502,
			"modpack_install_failed",
			"The server did not accept the pack's settings, so nothing was installed. Try again."
		);
	}
	try {
		await deps.hub.call(
			serverId,
			"game.reinstall",
			{ wipeData: input.wipeData },
			{ timeoutMs: rpcTimeoutFor("game.reinstall") }
		);
	} catch (error) {
		if (error instanceof RpcError && !NO_ANSWER.has(error.code)) {
			await restore();
		}
		throw error;
	}
}
