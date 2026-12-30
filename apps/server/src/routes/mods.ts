import { toObjectId } from "@alchemy/db/ids";
import { InstalledModRecord } from "@alchemy/db/models/installed-mod.model";
import {
	InstallModInputSchema,
	ModSearchQuerySchema,
	modTargetFor,
	PluginSourceSchema,
	RemoveModInputSchema,
} from "@alchemy/shared/mods";
import { Effect } from "effect";
import { Hono } from "hono";
import { z } from "zod";

import { attempt, attemptSync, RateLimited } from "../effect/errors";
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
import { extendRequestTimeout } from "../lib/request-timeout";
import { logActivity } from "../services/activity";
import {
	effectiveVariables,
	installMod,
	listInstalledMods,
	planModInstall,
	requiredProjects,
	requireModTarget,
	unsupportedReason,
} from "../services/mods";
import { PluginSources } from "../services/plugin-sources";
import { requireUser } from "../services/session";
import { rpcTimeoutFor } from "../tunnel/rpc";
import type { AppDeps, AppEnv } from "../types";

const PROJECT_PARAM = /^[\w.-]{1,64}$/;
const SourceQuery = z.object({
	source: PluginSourceSchema.default("modrinth"),
});
const DISABLED_SUFFIX = /\.disabled$/;

/**
 * F4: Modrinth search / install / remove (Minecraft Java), permission
 * `mods`, as Effects. Modrinth and plugin source errors keep their status
 * and body (`attempt` maps them, upstream ones through `UpstreamFailure`).
 */
export function createModRoutes(deps: AppDeps) {
	const { hub, modrinth, plugins } = deps;
	const app = new Hono<AppEnv>();
	const routes = effectRoutes(deps);
	app.use("*", requireUser(deps));

	/** The server's mod target, or 409 `mods_unsupported`. */
	const modTarget = Effect.flatMap(CurrentServer, ({ server }) =>
		attempt(() => requireModTarget(modrinth, server))
	);

	app.get(
		"/:id/mods",
		routes.server(
			"mods",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const { server, serverId } = yield* CurrentServer;
				const latestRelease =
					server.gameId === "minecraft-java"
						? yield* attempt(() => modrinth.latestRelease())
						: null;
				const target = modTargetFor(
					server.gameId,
					effectiveVariables(server),
					latestRelease
				);
				if (!target) {
					return c.json({
						mods: [],
						reason: unsupportedReason(server),
						target: null,
					});
				}
				const mods = yield* attempt(() =>
					listInstalledMods({ hub, modrinth, serverId }, target)
				);
				return c.json({ mods, reason: null, target });
			})
		)
	);

	app.get(
		"/:id/mods/search",
		routes.server(
			"mods",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const target = yield* modTarget;
				const query = yield* queryParams(ModSearchQuerySchema);
				const { source } = query;
				if (source !== "modrinth") {
					// v4 F6: Hangar / Spiget for plugin servers.
					yield* attemptSync(() =>
						PluginSources.assertPluginTarget(target, source)
					);
					const result = yield* attempt(() =>
						plugins.search(source, target, query)
					);
					return c.json({ ...result, target });
				}
				const result = yield* attempt(() => modrinth.search(target, query));
				return c.json({ ...result, target });
			})
		)
	);

	app.get(
		"/:id/mods/projects/:projectId/versions",
		routes.server(
			"mods",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const target = yield* modTarget;
				const projectId = yield* routeParam("projectId");
				const { source } = yield* queryParams(SourceQuery);
				if (source !== "modrinth") {
					yield* attemptSync(() =>
						PluginSources.assertPluginTarget(target, source)
					);
					return c.json({
						versions: yield* attempt(() =>
							plugins.versions(source, projectId, target)
						),
					});
				}
				if (!PROJECT_PARAM.test(projectId)) {
					return c.json({ versions: [] });
				}
				return c.json({
					versions: yield* attempt(() => modrinth.versions(projectId, target)),
				});
			})
		)
	);

	app.post(
		"/:id/mods/install",
		routes.server(
			"mods",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const user = yield* CurrentUser;
				const { serverId } = yield* CurrentServer;
				const target = yield* modTarget;
				const input = yield* jsonBody(InstallModInputSchema);
				const wait = deps.limits.files.take(user.id, 2);
				if (wait > 0) {
					return yield* new RateLimited({ retryAfterSeconds: wait });
				}
				const plan = yield* attempt(() =>
					input.source === "modrinth"
						? planModInstall(modrinth, target, input)
						: plugins.planInstall(input.source, target, input)
				);
				extendRequestTimeout(c, rpcTimeoutFor("fs.pull"));
				const mod = yield* attempt(() =>
					installMod(
						{ hub, serverId, userId: user.id },
						{ ...plan, replaces: input.replaces }
					)
				);
				yield* attempt(() =>
					logActivity({
						message: `Installed ${plan.projectTitle} ${plan.version.versionNumber}`,
						metadata: {
							path: plan.path,
							projectId: plan.version.projectId,
							source: input.source,
							versionId: plan.version.id,
						},
						serverId,
						type: "mods.install",
						userId: user.id,
					})
				);
				return c.json({
					dependencies: yield* attempt(() =>
						requiredProjects(modrinth, plan.version)
					),
					mod,
					restartRequired: true,
				});
			})
		)
	);

	app.post(
		"/:id/mods/remove",
		routes.server(
			"mods",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const user = yield* CurrentUser;
				const { serverId } = yield* CurrentServer;
				const target = yield* modTarget;
				const { fileName } = yield* jsonBody(RemoveModInputSchema);
				const wait = deps.limits.files.take(user.id);
				if (wait > 0) {
					return yield* new RateLimited({ retryAfterSeconds: wait });
				}
				const path = `${target.directory}/${fileName}`;
				yield* attempt(() =>
					hub.call(serverId, "fs.delete", { paths: [path] })
				);
				yield* attempt(() =>
					InstalledModRecord.deleteMany({
						path: { $in: [path, path.replace(DISABLED_SUFFIX, "")] },
						serverId: toObjectId(serverId),
					}).exec()
				);
				yield* attempt(() =>
					logActivity({
						message: `Removed ${fileName}`,
						metadata: { path },
						serverId,
						type: "mods.remove",
						userId: user.id,
					})
				);
				return c.json({ ok: true });
			})
		)
	);

	assertServerRoutes(app);
	return app;
}
