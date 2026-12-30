import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import {
	ActivateWorldInputSchema,
	DEFAULT_WORLD_NAME,
	ImportWorldInputSchema,
	ResetWorldInputSchema,
	supportsWorlds,
	WORLD_EXPORT_DIR,
	WORLD_LEVEL_VARIABLE,
	WorldNameSchema,
	type WorldsResponse,
} from "@alchemy/shared/worlds";
import { Effect } from "effect";
import type { Hono } from "hono";
import { z } from "zod";

import { attempt, attemptSync, failureFromHttp } from "../effect/errors";
import {
	CurrentUser,
	type EffectRoutes,
	HonoContext,
	jsonBody,
	queryParams,
	routeParam,
} from "../effect/hono";
import { applyRuntimeConfig } from "../lib/apply-config";
import { agentOutdated, conflict, notFound } from "../lib/errors";
import { beginTask, longTask } from "../lib/long-task";
import { extendRequestTimeout } from "../lib/request-timeout";
import {
	assertPermission,
	type ServerContext,
	type ServerRouteContext,
	serverFor,
} from "../services/access";
import { logActivity } from "../services/activity";
import {
	assertGameChange,
	createSafetyBackup,
	setServerVariables,
	startAgain,
	stopIfRunning,
} from "../services/game-ops";
import { effectiveVariables } from "../services/mods";
import { changeKey, workKey } from "../services/server-tasks";
import { RpcError, rpcTimeoutFor } from "../tunnel/rpc";
import type { AppDeps, AppEnv } from "../types";
import { agentOffline, CHANGE_TIMEOUT_MS, stamp } from "./game-change";

/** What a world change is called while it runs. */
const WORLD_CHANGE_TITLES = {
	activate: "Switching the world",
	import: "Importing a world",
	reset: "Resetting the world",
} as const;

/** v4 world management routes (F8), added to the game content routes. */
export function addWorldRoutes(
	app: Hono<AppEnv>,
	deps: AppDeps,
	routes: EffectRoutes
): void {
	const { hub } = deps;

	/**
	 * `serverFor` with `permission`, then the world checks. Run inside the
	 * route (not through `routes.server`) because the world changes read
	 * their body before the access check, as they always did.
	 */
	const worldsServer = (permission: "files.read" | "files.write") =>
		Effect.gen(function* () {
			const c = yield* HonoContext;
			const context: ServerContext = yield* attempt(() =>
				serverFor(c as unknown as ServerRouteContext, permission)
			);
			if (!supportsWorlds(context.server.gameId)) {
				return yield* Effect.fail(
					failureFromHttp(
						conflict(
							"World management is available for Minecraft servers",
							"worlds_unsupported"
						)
					)
				);
			}
			if (!hub.isConnected(context.serverId)) {
				return yield* Effect.fail(failureFromHttp(agentOffline()));
			}
			// Before any backup or stop: an old agent answers 409 up front.
			if (!hub.hasFeature(context.serverId, "worlds")) {
				return yield* Effect.fail(failureFromHttp(agentOutdated("worlds")));
			}
			return context;
		});

	const levelVariable = (server: GameServerDoc) =>
		WORLD_LEVEL_VARIABLE[server.gameId as keyof typeof WORLD_LEVEL_VARIABLE];

	/**
	 * Point the startup level variable at the active world and push the config.
	 * Without an active world (its folder is gone until the next start) that is
	 * `expected`, the world that was reset; the variable stays when it is unknown.
	 */
	const syncLevel = async (
		server: GameServerDoc,
		worlds: WorldsResponse,
		expected: string | undefined
	) => {
		const active = worlds.active ?? expected;
		if (active === undefined) {
			return server;
		}
		const key = levelVariable(server);
		const fallback =
			DEFAULT_WORLD_NAME[server.gameId as keyof typeof DEFAULT_WORLD_NAME];
		const current = effectiveVariables(server)[key] || fallback;
		if (current === active) {
			return server;
		}
		const updated = await setServerVariables(deps, server, {
			[key]: active === fallback ? "" : active,
		});
		await applyRuntimeConfig(deps, updated, { restart: false });
		return updated;
	};

	/**
	 * Backup, stop, run, sync the level variable, start again (when it was
	 * running). The game is started again whether the change worked or not
	 * (like a `finally`); then the change's own outcome is returned.
	 */
	const changeWorld = (
		action: "activate" | "import" | "reset",
		options: { backup: boolean; expected?: string; stop: boolean },
		run: (serverId: string) => Promise<WorldsResponse>
	) =>
		Effect.gen(function* () {
			const c = yield* HonoContext;
			const user = yield* CurrentUser;
			const { access, server, serverId } = yield* worldsServer("files.write");
			yield* attemptSync(() => assertPermission(access, "power"));
			// v5 B7: a world change restarts the game (when it was running).
			yield* attemptSync(() => assertGameChange(deps, server, "restart"));
			yield* attempt(() =>
				beginTask(c, {
					key: changeKey(serverId),
					serverId,
					title: WORLD_CHANGE_TITLES[action],
					userId: user.id,
				})
			);
			extendRequestTimeout(c, CHANGE_TIMEOUT_MS);
			if (options.backup) {
				yield* attempt(() =>
					createSafetyBackup(
						deps,
						serverId,
						`Before world ${action} ${stamp()}`,
						user.id
					)
				);
			}
			const wasRunning = options.stop
				? yield* attempt(() => stopIfRunning(deps, server))
				: false;
			const outcome = yield* Effect.exit(
				Effect.gen(function* () {
					const worlds = yield* attempt(() => run(serverId));
					yield* attempt(() => syncLevel(server, worlds, options.expected));
					return worlds;
				})
			);
			if (wasRunning) {
				yield* attempt(() => startAgain(deps, serverId));
			}
			return yield* outcome;
		});

	const worldActivity = (
		message: string,
		type: string,
		metadata: Record<string, unknown>
	) =>
		Effect.gen(function* () {
			const c = yield* HonoContext;
			const user = yield* CurrentUser;
			yield* attempt(() =>
				logActivity({
					message,
					metadata,
					serverId: c.req.param("id") ?? "",
					type,
					userId: user.id,
				})
			);
		});

	app.get(
		"/:id/worlds",
		routes.user(
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const { serverId } = yield* worldsServer("files.read");
				const { sizes } = yield* queryParams(
					z.object({ sizes: z.enum(["true", "false"]).default("false") })
				);
				return c.json(
					yield* attempt(() =>
						hub.call(
							serverId,
							"world.list",
							{ sizes: sizes === "true" },
							{
								timeoutMs: rpcTimeoutFor("world.list"),
							}
						)
					)
				);
			})
		)
	);

	app.post(
		"/:id/worlds/activate",
		longTask(
			routes.user(
				Effect.gen(function* () {
					const c = yield* HonoContext;
					const input = yield* jsonBody(ActivateWorldInputSchema);
					const worlds = yield* changeWorld(
						"activate",
						{ backup: input.backup, stop: true },
						(serverId) =>
							hub.call(
								serverId,
								"world.activate",
								{ name: input.name },
								{ timeoutMs: rpcTimeoutFor("world.activate") }
							)
					);
					yield* worldActivity(
						`Activated world "${input.name}"`,
						"worlds.activated",
						{ name: input.name }
					);
					return c.json(worlds);
				})
			)
		)
	);

	app.post(
		"/:id/worlds/reset",
		longTask(
			routes.user(
				Effect.gen(function* () {
					const c = yield* HonoContext;
					const input = yield* jsonBody(ResetWorldInputSchema);
					const worlds = yield* changeWorld(
						"reset",
						{ backup: input.backup, expected: input.name, stop: true },
						(serverId) =>
							hub.call(
								serverId,
								"world.reset",
								{
									...(input.name ? { name: input.name } : {}),
									...(input.seed === undefined ? {} : { seed: input.seed }),
								},
								{ timeoutMs: rpcTimeoutFor("world.reset") }
							)
					);
					yield* worldActivity(
						`Reset world${input.name ? ` "${input.name}"` : ""}`,
						"worlds.reset",
						{
							name: input.name ?? null,
							seed: input.seed ?? null,
						}
					);
					return c.json(worlds);
				})
			)
		)
	);

	app.post(
		"/:id/worlds/import",
		longTask(
			routes.user(
				Effect.gen(function* () {
					const c = yield* HonoContext;
					const input = yield* jsonBody(ImportWorldInputSchema);
					const worlds = yield* changeWorld(
						"import",
						// Agents import only while the game is stopped (activating or not);
						// the game starts again afterwards when it was running.
						{ backup: input.backup, stop: true },
						(serverId) =>
							hub.call(
								serverId,
								"world.import",
								{
									activate: input.activate,
									name: input.name,
									path: input.path,
								},
								{ timeoutMs: rpcTimeoutFor("world.import") }
							)
					);
					yield* worldActivity(
						`Imported world "${input.name}"`,
						"worlds.imported",
						{
							activate: input.activate,
							name: input.name,
						}
					);
					return c.json(worlds);
				})
			)
		)
	);

	app.post(
		"/:id/worlds/download",
		longTask(
			routes.user(
				Effect.gen(function* () {
					const c = yield* HonoContext;
					const user = yield* CurrentUser;
					const { access, serverId } = yield* worldsServer("files.read");
					yield* attemptSync(() => assertPermission(access, "files.write"));
					const { name } = yield* jsonBody(z.object({ name: WorldNameSchema }));
					const { worlds } = yield* attempt(() =>
						hub.call(serverId, "world.list", { sizes: false })
					);
					const world = worlds.find((entry) => entry.name === name);
					if (!world) {
						return yield* Effect.fail(
							failureFromHttp(notFound("World not found"))
						);
					}
					yield* attempt(() =>
						beginTask(c, {
							key: workKey(serverId, "world-download", name),
							serverId,
							title: `Zipping the world ${name}`,
							userId: user.id,
						})
					);
					const path = `${WORLD_EXPORT_DIR}/${name.replaceAll(" ", "_")}-${stamp()}.zip`;
					extendRequestTimeout(c, rpcTimeoutFor("fs.compress"));
					yield* attempt(() =>
						hub
							.call(serverId, "fs.mkdir", { path: WORLD_EXPORT_DIR })
							.catch((error) => {
								if (
									!(
										error instanceof RpcError && error.code === "already_exists"
									)
								) {
									throw error;
								}
							})
					);
					yield* attempt(() =>
						hub.call(
							serverId,
							"fs.compress",
							{
								destination: path,
								paths: [world.path, ...world.dimensionPaths],
							},
							{ timeoutMs: rpcTimeoutFor("fs.compress") }
						)
					);
					return c.json({ path });
				})
			)
		)
	);

	app.delete(
		"/:id/worlds/:name",
		routes.user(
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const { serverId } = yield* worldsServer("files.write");
				const raw = yield* routeParam("name");
				// `decodeURIComponent` throws on a broken escape: the old 500.
				const parsed = yield* attemptSync(() =>
					WorldNameSchema.safeParse(decodeURIComponent(raw))
				);
				if (!parsed.success) {
					return yield* Effect.fail(
						failureFromHttp(notFound("World not found"))
					);
				}
				const worlds = yield* attempt(() =>
					hub.call(
						serverId,
						"world.delete",
						{ name: parsed.data },
						{
							timeoutMs: rpcTimeoutFor("world.delete"),
						}
					)
				);
				yield* worldActivity(
					`Deleted world "${parsed.data}"`,
					"worlds.deleted",
					{
						name: parsed.data,
					}
				);
				return c.json(worlds);
			})
		)
	);
}
