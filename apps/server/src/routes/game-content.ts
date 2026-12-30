import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import { GAMES } from "@alchemy/shared/games";
import { javaRuntimeIssue } from "@alchemy/shared/java-runtime";
import {
	InstallModpackInputSchema,
	MODPACK_VARIABLE_KEYS,
	ModpackSearchQuerySchema,
	ModpackSourceSchema,
	modpackGameVersion,
	modpackVariables,
} from "@alchemy/shared/modpacks";
import {
	ChangeVersionInputSchema,
	type ChangeVersionResponse,
	isDowngrade,
	isSupportedMinecraftVersion,
	LOADER_VERSION_VARIABLES,
	type MinecraftServerType,
	type ServerVersionDto,
} from "@alchemy/shared/versions";
import { Effect } from "effect";
import { Hono } from "hono";
import type { z } from "zod";

import { attempt, attemptSync, failureFromHttp } from "../effect/errors";
import {
	assertServerRoutes,
	CurrentServer,
	CurrentUser,
	effectRoutes,
	HonoContext,
	jsonBody,
	queryParams,
	routeParam,
} from "../effect/hono";
import { applyRuntimeConfig } from "../lib/apply-config";
import { ApiHttpError, badRequest, conflict, notFound } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import { beginTask, longTask } from "../lib/long-task";
import { extendRequestTimeout } from "../lib/request-timeout";
import { assertPermission } from "../services/access";
import { logActivity } from "../services/activity";
import {
	assertGameChange,
	assertReinstallAllowed,
	createSafetyBackup,
	setServerVariables,
} from "../services/game-ops";
import { modpackPreflight } from "../services/modpacks";
import { effectiveVariables, modrinthModRecords } from "../services/mods";
import { changeKey } from "../services/server-tasks";
import { requireUser } from "../services/session";
import { rpcTimeoutFor } from "../tunnel/rpc";
import type { AppDeps, AppEnv } from "../types";
import { agentOffline, CHANGE_TIMEOUT_MS, stamp } from "./game-change";
import { addWorldRoutes } from "./worlds";

const log = createLogger("routes.game-content");

const MAX_COMPAT_LOOKUPS = 25;
const EXACT_VERSION = /^\d+\.\d+(?:\.\d+)?(?:-[\w.-]+)?$/;

function requireJava(server: GameServerDoc, code: string, what: string): void {
	if (server.gameId !== "minecraft-java") {
		throw conflict(`${what} are available for Minecraft Java servers`, code);
	}
}

/** Loader pins and modpack variables do not survive a version change. */
const CLEARED_ON_VERSION_CHANGE: Record<string, string> = Object.fromEntries(
	[...LOADER_VERSION_VARIABLES, ...MODPACK_VARIABLE_KEYS].map((key) => [
		key,
		"",
	])
);

/**
 * Validate a version change against the catalog: `version` is what is
 * written to VERSION, `target` the exact version it means (LATEST resolved;
 * null when unknown). Upstream outages skip the existence check.
 */
async function resolveTargetVersion(
	versions: AppDeps["versions"],
	input: { type: MinecraftServerType; version: string }
): Promise<{ target: string | null; version: string }> {
	const upper = input.version.toUpperCase();
	const version =
		upper === "LATEST" || upper === "SNAPSHOT" ? upper : input.version;
	if (!isSupportedMinecraftVersion(version)) {
		throw new ApiHttpError(
			400,
			"version_unsupported",
			`Minecraft ${version} is too old for this server image`
		);
	}
	const exact = EXACT_VERSION.test(version) ? version : null;
	let list: Awaited<ReturnType<AppDeps["versions"]["list"]>>;
	try {
		list = await versions.list(input.type, version === "SNAPSHOT");
	} catch (error) {
		log.warn("version list unavailable; skipping existence check", {
			error: errorMessage(error),
		});
		return { target: exact, version };
	}
	if (exact && !list.versions.some((entry) => entry.version === exact)) {
		throw new ApiHttpError(
			400,
			"version_unsupported",
			`${input.type} has no version ${exact}`
		);
	}
	return {
		target: exact ?? (version === "LATEST" ? list.latest : null),
		version,
	};
}

/**
 * v4 game content routes: Minecraft version switcher (F7), world
 * management (F8) and one-click modpacks (F6), as Effects. The long agent
 * RPCs keep their `extendRequestTimeout` calls; the changes are POSTs, so
 * they run to the end when the client goes away.
 */
export function createGameContentRoutes(deps: AppDeps) {
	const { hub, modpacks, versions } = deps;
	const app = new Hono<AppEnv>();
	const routes = effectRoutes(deps);
	app.use("*", requireUser(deps));

	/** The `:id` server, Minecraft Java only (409 `code` otherwise). */
	const javaServer = (code: string, what: string) =>
		Effect.flatMap(CurrentServer, (context) =>
			Effect.as(
				attemptSync(() => requireJava(context.server, code, what)),
				context
			)
		);

	// ---- versions (F7) ------------------------------------------------------

	app.get(
		"/:id/version",
		routes.server(
			"settings",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const { server } = yield* javaServer(
					"versions_unsupported",
					"Version changes"
				);
				const variables = effectiveVariables(server);
				const body: ServerVersionDto = {
					configured: variables.VERSION || "LATEST",
					lastRunVersion: server.lastRunVersion ?? null,
					type: (variables.TYPE || "PAPER").toUpperCase(),
				};
				return c.json(body);
			})
		)
	);

	app.post(
		"/:id/version",
		longTask(
			routes.server(
				"settings",
				Effect.gen(function* () {
					const c = yield* HonoContext;
					const user = yield* CurrentUser;
					const { access, server, serverId } = yield* CurrentServer;
					yield* attemptSync(() => assertPermission(access, "power"));
					yield* attemptSync(() =>
						requireJava(server, "versions_unsupported", "Version changes")
					);
					// v5 B7: a version change restarts the game.
					yield* attemptSync(() => assertGameChange(deps, server, "restart"));
					const input = yield* jsonBody(ChangeVersionInputSchema);
					const { target, version } = yield* attempt(() =>
						resolveTargetVersion(versions, input)
					);
					const from = server.lastRunVersion ?? null;
					if (target && isDowngrade(from, target) && !input.confirmDowngrade) {
						return yield* Effect.fail(
							failureFromHttp(
								new ApiHttpError(
									409,
									"downgrade_requires_confirmation",
									`Moving from ${from} to ${target} is a downgrade and can corrupt the world`,
									{ from, to: target }
								)
							)
						);
					}
					const online = hub.isConnected(serverId);
					// The safety backup needs the agent; never drop a requested one and
					// apply the version on the next wake without it.
					if (input.backup && !online) {
						return yield* Effect.fail(failureFromHttp(agentOffline()));
					}
					yield* attempt(() =>
						beginTask(c, {
							key: changeKey(serverId),
							serverId,
							title: `Changing the version to ${input.type} ${version}`,
							userId: user.id,
						})
					);
					extendRequestTimeout(c, CHANGE_TIMEOUT_MS);
					let backupId: string | null = null;
					if (input.backup) {
						const backup = yield* attempt(() =>
							createSafetyBackup(
								deps,
								serverId,
								`Before version change ${from ?? "unknown"} -> ${target ?? version}`,
								user.id
							)
						);
						backupId = backup.id;
					}
					const updated = yield* attempt(() =>
						setServerVariables(deps, server, {
							...CLEARED_ON_VERSION_CHANGE,
							TYPE: input.type,
							VERSION: version,
						})
					);
					const restarting = online
						? yield* attempt(() =>
								applyRuntimeConfig(deps, updated, { restart: true })
							)
						: false;
					const incompatibleMods = target
						? yield* attempt(() => incompatibleModsFor(deps, serverId, target))
						: [];
					yield* attempt(() =>
						logActivity({
							message: `Version changed to ${input.type} ${version}${from ? ` (was ${from})` : ""}`,
							metadata: {
								backupId,
								from,
								to: target ?? version,
								type: input.type,
							},
							serverId,
							type: "server.version_changed",
							userId: user.id,
						})
					);
					const body: ChangeVersionResponse = {
						backupId,
						incompatibleMods,
						restarting,
					};
					return c.json(body);
				})
			)
		)
	);

	addWorldRoutes(app, deps, routes);

	// ---- modpacks (F6) ------------------------------------------------------

	app.get(
		"/:id/modpacks/search",
		routes.server(
			"mods",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				yield* javaServer("modpacks_unsupported", "Modpacks");
				const query = yield* queryParams(ModpackSearchQuerySchema);
				return c.json(yield* attempt(() => modpacks.search(query)));
			})
		)
	);

	app.get(
		"/:id/modpacks/:source/:packId/versions",
		routes.server(
			"mods",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				yield* javaServer("modpacks_unsupported", "Modpacks");
				const source = ModpackSourceSchema.safeParse(
					yield* routeParam("source")
				);
				if (!source.success) {
					return yield* Effect.fail(
						failureFromHttp(notFound("Unknown modpack source"))
					);
				}
				const rawPackId = yield* routeParam("packId");
				const packId = yield* attemptSync(() => decodeURIComponent(rawPackId));
				return c.json({
					versions: yield* attempt(() =>
						modpacks.versions(source.data, packId)
					),
				});
			})
		)
	);

	const preflightFor = async (
		server: GameServerDoc,
		input: z.infer<typeof InstallModpackInputSchema>
	) => {
		const version = await modpacks.resolveVersion(
			input.source,
			input.packId,
			input.versionId
		);
		const stats = deps.bus.getStats(server._id.toString());
		const freeDiskBytes =
			stats && stats.diskTotalBytes > 0
				? Math.max(0, stats.diskTotalBytes - stats.diskUsedBytes)
				: null;
		return modpackPreflight({
			force: input.force,
			freeDiskBytes,
			gameId: server.gameId,
			location: server.location,
			planId: server.planId,
			version,
		});
	};

	app.post(
		"/:id/modpacks/preflight",
		routes.server(
			"mods",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const { server } = yield* javaServer(
					"modpacks_unsupported",
					"Modpacks"
				);
				const input = yield* jsonBody(InstallModpackInputSchema);
				return c.json(yield* attempt(() => preflightFor(server, input)));
			})
		)
	);

	app.post(
		"/:id/modpacks/install",
		longTask(
			routes.server(
				"mods",
				Effect.gen(function* () {
					const c = yield* HonoContext;
					const user = yield* CurrentUser;
					const { access, server, serverId } = yield* CurrentServer;
					yield* attemptSync(() => assertPermission(access, "power"));
					yield* attemptSync(() =>
						requireJava(server, "modpacks_unsupported", "Modpacks")
					);
					yield* attemptSync(() => assertReinstallAllowed(deps, server));
					const input = yield* jsonBody(InstallModpackInputSchema);
					// pt-java: no CurseForge pack on Java 8 or 16 (before any backup or wipe).
					const javaIssue = javaRuntimeIssue(GAMES["minecraft-java"], {
						...effectiveVariables(server),
						...modpackVariables({
							packId: input.packId,
							source: input.source,
							versionId: input.versionId ?? null,
						}),
					});
					if (javaIssue) {
						return yield* Effect.fail(failureFromHttp(badRequest(javaIssue)));
					}
					if (!hub.isConnected(serverId)) {
						return yield* Effect.fail(failureFromHttp(agentOffline()));
					}
					const preflight = yield* attempt(() => preflightFor(server, input));
					if (!preflight.ok) {
						return yield* Effect.fail(
							failureFromHttp(
								new ApiHttpError(
									409,
									"preflight_failed",
									preflight.warnings[0] ??
										"The server does not meet the pack's requirements",
									preflight
								)
							)
						);
					}
					yield* attempt(() =>
						beginTask(c, {
							key: changeKey(serverId),
							serverId,
							title: `Installing the modpack ${input.packId}`,
							userId: user.id,
						})
					);
					extendRequestTimeout(c, CHANGE_TIMEOUT_MS);
					let backupId: string | null = null;
					if (input.backup) {
						backupId = (yield* attempt(() =>
							createSafetyBackup(
								deps,
								serverId,
								`Before modpack ${input.packId} ${stamp()}`,
								user.id
							)
						)).id;
					}
					const selection = {
						packId: input.packId,
						source: input.source,
						versionId: input.versionId ?? null,
					};
					const variables = {
						...modpackVariables(selection),
						...modpackGameVersion(
							selection,
							preflight.version?.gameVersion ?? null
						),
					};
					const updated = yield* attempt(() =>
						setServerVariables(deps, server, variables)
					);
					yield* attempt(() =>
						applyRuntimeConfig(deps, updated, { restart: false })
					);
					yield* attempt(() =>
						hub.call(
							serverId,
							"game.reinstall",
							{ wipeData: input.wipeData },
							{
								timeoutMs: rpcTimeoutFor("game.reinstall"),
							}
						)
					);
					yield* attempt(() =>
						logActivity({
							message: `Installing ${input.source} modpack ${input.packId}${preflight.version ? ` (${preflight.version.name})` : ""}${input.wipeData ? ", data wiped" : ""}`,
							metadata: {
								backupId,
								packId: input.packId,
								source: input.source,
								versionId: input.versionId ?? null,
								wipeData: input.wipeData,
							},
							serverId,
							type: "mods.modpack_installed",
							userId: user.id,
						})
					);
					return c.json({ backupId, preflight, variables });
				})
			)
		)
	);

	assertServerRoutes(app);
	return app;

	/** Installed Modrinth mods whose version does not list the target game version. */
	async function incompatibleModsFor(
		d: Pick<AppDeps, "modrinth">,
		serverId: string,
		target: string
	): Promise<ChangeVersionResponse["incompatibleMods"]> {
		const records = await modrinthModRecords(serverId, MAX_COMPAT_LOOKUPS);
		const out: ChangeVersionResponse["incompatibleMods"] = [];
		for (const record of records) {
			try {
				const version = await d.modrinth.version(record.versionId);
				if (!version.gameVersions.includes(target)) {
					out.push({
						fileName: record.path.split("/").at(-1) ?? record.path,
						title: record.title,
					});
				}
			} catch {
				// Unknown upstream version: no warning.
			}
		}
		return out;
	}
}
