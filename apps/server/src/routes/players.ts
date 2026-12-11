import { GAMES } from "@alchemy/shared/games";
import {
	gameHasPlayerList,
	PLAYER_LIST_FILES,
	PlayerActionError,
	PlayerActionInputSchema,
	type PlayersSnapshot,
	playerActionCommands,
} from "@alchemy/shared/players";
import { Effect } from "effect";
import { Hono } from "hono";

import {
	attempt,
	attemptSync,
	failureFromHttp,
	RateLimited,
} from "../effect/errors";
import {
	CurrentServer,
	CurrentUser,
	effectRoutes,
	HonoContext,
	jsonBody,
} from "../effect/hono";
import { AgentTunnel, Deps, Logger } from "../effect/services";
import { agentOutdated, badRequest } from "../lib/errors";
import { errorMessage } from "../lib/logger";
import { parsePlayerList } from "../lib/player-lists";
import { logActivity } from "../services/activity";
import { requireUser } from "../services/session";
import { RpcError } from "../tunnel/rpc";
import type { AppDeps, AppEnv } from "../types";

function emptySnapshot(): PlayersSnapshot {
	return {
		fetchedAt: Date.now(),
		max: 0,
		online: 0,
		players: [],
		source: "none",
		supported: false,
	};
}

/** The console commands of a player action (400 for an action the game lacks). */
function actionCommands(
	gameId: Parameters<typeof playerActionCommands>[0],
	input: Parameters<typeof playerActionCommands>[1]
): string[] {
	try {
		return playerActionCommands(gameId, input);
	} catch (error) {
		if (error instanceof PlayerActionError) {
			throw badRequest(error.message);
		}
		throw error;
	}
}

/**
 * F3: online players, player actions (via console), list files. Permission
 * `players`. As Effects.
 */
export function createPlayerRoutes(deps: AppDeps) {
	const app = new Hono<AppEnv>();
	const routes = effectRoutes(deps);
	app.use("*", requireUser(deps));

	app.get(
		"/:id/players",
		routes.server(
			"players",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const { server, serverId } = yield* CurrentServer;
				const { bus, hub } = yield* AgentTunnel;
				if (!(gameHasPlayerList(server.gameId) && hub.isConnected(serverId))) {
					return c.json(emptySnapshot());
				}
				if (!hub.hasFeature(serverId, "players")) {
					return yield* Effect.fail(failureFromHttp(agentOutdated("players")));
				}
				// An agent from before the A2S lists answers a Rust, Valheim or
				// Project Zomboid server with "unsupported": ask for a redeploy.
				if (
					GAMES[server.gameId].family === "generic" &&
					!hub.hasFeature(serverId, "players-a2s")
				) {
					return yield* Effect.fail(
						failureFromHttp(agentOutdated("players-a2s"))
					);
				}
				const snapshot = yield* attempt(() =>
					hub.call(serverId, "players.list", {}).then(
						(result): PlayersSnapshot | null => result,
						(error: unknown) => {
							if (error instanceof RpcError && error.code === "agent_offline") {
								return null;
							}
							throw error;
						}
					)
				);
				if (!snapshot) {
					return c.json(emptySnapshot());
				}
				bus.setPlayers(serverId, snapshot);
				return c.json(snapshot);
			})
		)
	);

	app.post(
		"/:id/players/action",
		routes.server(
			"players",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const user = yield* CurrentUser;
				const { server, serverId } = yield* CurrentServer;
				const { limits } = yield* Deps;
				const { hub } = yield* AgentTunnel;
				const input = yield* jsonBody(PlayerActionInputSchema);
				const commands = yield* attemptSync(() =>
					actionCommands(server.gameId, input)
				);
				const wait = limits.commands.take(user.id, commands.length);
				if (wait > 0) {
					return yield* new RateLimited({ retryAfterSeconds: wait });
				}
				for (const command of commands) {
					yield* attempt(() =>
						hub.call(serverId, "console.command", { command })
					);
				}
				const target =
					input.name ?? input.steamId ?? String(input.userId ?? "");
				yield* attempt(() =>
					logActivity({
						message: `Player ${input.action.replace("_", " ")}: ${target}`,
						metadata: {
							commands,
							name: input.name ?? null,
							steamId: input.steamId ?? null,
							userId: input.userId ?? null,
						},
						serverId,
						type: `players.${input.action}`,
						userId: user.id,
					})
				);
				return c.json({ commands, ok: true });
			})
		)
	);

	app.get(
		"/:id/players/lists",
		routes.server(
			"players",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const { server, serverId } = yield* CurrentServer;
				const { hub } = yield* AgentTunnel;
				const log = (yield* Logger).forScope("routes.players");
				const files = PLAYER_LIST_FILES[server.gameId] ?? [];
				const lists = yield* Effect.forEach(
					files,
					(file) =>
						Effect.gen(function* () {
							const content = yield* attempt(() =>
								hub.call(serverId, "fs.readText", { path: file.path }).then(
									(result) => result.content,
									(error: unknown) => {
										if (
											error instanceof RpcError &&
											error.code === "not_found"
										) {
											return "";
										}
										throw error;
									}
								)
							);
							let entries: ReturnType<typeof parsePlayerList> = [];
							try {
								entries = parsePlayerList(server.gameId, file.key, content);
							} catch (error) {
								log.warn("unparseable player list", {
									error: errorMessage(error),
									path: file.path,
									serverId,
								});
							}
							return { ...file, entries };
						}),
					{ concurrency: "unbounded" }
				);
				return c.json({ lists });
			})
		)
	);

	return app;
}
