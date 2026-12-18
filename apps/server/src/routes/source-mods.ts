import type { GameServerFields } from "@alchemy/db/models/game-server.model";
import { SaveSourceAdminsInputSchema } from "@alchemy/shared/source-admins";
import {
	FRAMEWORK_NAMES,
	InstallSourcePluginInputSchema,
	RemoveSourceCatalogInputSchema,
	type SourceModsResponse,
	type SourceModTarget,
	SourcePluginNameInputSchema,
	sourceModsUnsupportedReason,
	sourceModTargetFor,
	ToggleSourcePluginInputSchema,
} from "@alchemy/shared/source-mods";
import { Hono } from "hono";

import { conflict, tooManyRequests } from "../lib/errors";
import { extendRequestTimeout } from "../lib/request-timeout";
import { readJson } from "../lib/validate";
import { serverFor } from "../services/access";
import { logActivity } from "../services/activity";
import { requireUser } from "../services/session";
import {
	catalogInstallTimeoutMs,
	installCatalogPlugin,
	removeCatalogPlugin,
} from "../services/source-mod-catalog";
import {
	installFramework,
	readAdmins,
	refreshPlugins,
	removeFramework,
	removePlugin,
	saveAdmins,
	sourceModStatus,
	togglePlugin,
} from "../services/source-mods";
import { rpcTimeoutFor } from "../tunnel/rpc";
import type { AppDeps, AppEnv } from "../types";

/** The plugin target of a server, or 409 `mods_unsupported`. */
function requireTarget(server: Pick<GameServerFields, "gameId">) {
	const target = sourceModTargetFor(server.gameId);
	if (!target) {
		throw conflict(
			sourceModsUnsupportedReason(server.gameId),
			"mods_unsupported"
		);
	}
	return target;
}

/**
 * SourceMod (TF2, Left 4 Dead 2) and CounterStrikeSharp (CS2): framework
 * install, plugins, catalog and game admins. Permission `mods`, like the
 * Minecraft routes in mods.ts. No route takes a URL or a path from the
 * client; see `@alchemy/shared/source-mods`.
 */
export function createSourceModRoutes(deps: AppDeps) {
	const { hub, sourceMods: upstream } = deps;
	const app = new Hono<AppEnv>();
	app.use("*", requireUser(deps));

	/** Changes that download or move many files cost more of the file budget. */
	const charge = (userId: string, cost = 1) => {
		const wait = deps.limits.files.take(userId, cost);
		if (wait > 0) {
			throw tooManyRequests(wait);
		}
	};

	app.get("/:id/source-mods", async (c) => {
		const { server, serverId } = await serverFor(c, "mods");
		const target = sourceModTargetFor(server.gameId);
		if (!target) {
			const none: SourceModsResponse = {
				catalog: [],
				framework: null,
				plugins: [],
				reason: sourceModsUnsupportedReason(server.gameId),
				target: null,
			};
			return c.json(none);
		}
		return c.json(
			await sourceModStatus({ hub, serverId, upstream }, server.gameId, target)
		);
	});

	app.post("/:id/source-mods/framework/install", async (c) => {
		const { user } = c.var;
		const { server, serverId } = await serverFor(c, "mods");
		const target = requireTarget(server);
		charge(user.id, 4);
		extendRequestTimeout(c, rpcTimeoutFor("fs.pull"));
		const result = await installFramework({ hub, serverId, upstream }, target);
		await logActivity({
			message: `Installed ${result.packages
				.map((pkg) => `${pkg.name} ${pkg.version}`)
				.join(" and ")}`,
			metadata: { packages: result.packages },
			serverId,
			type: "mods.install",
			userId: user.id,
		});
		return c.json(result);
	});

	app.post("/:id/source-mods/framework/remove", async (c) => {
		const { user } = c.var;
		const { server, serverId } = await serverFor(c, "mods");
		const target = requireTarget(server);
		charge(user.id, 2);
		await removeFramework({ hub, serverId, upstream }, target);
		await logActivity({
			message: `Removed ${FRAMEWORK_NAMES[target.framework]} and its plugins`,
			metadata: { framework: target.framework },
			serverId,
			type: "mods.remove",
			userId: user.id,
		});
		return c.json({ ok: true });
	});

	app.post("/:id/source-mods/catalog/install", async (c) => {
		const { user } = c.var;
		const { server, serverId } = await serverFor(c, "mods");
		const target = requireTarget(server);
		const { catalogId } = await readJson(c, InstallSourcePluginInputSchema);
		charge(user.id, 2);
		extendRequestTimeout(
			c,
			catalogInstallTimeoutMs({}, server.gameId, target, catalogId)
		);
		const result = await installCatalogPlugin(
			{ hub, serverId, upstream },
			server.gameId,
			target,
			catalogId
		);
		await logActivity({
			message: `Installed ${result.name} ${result.version}${
				result.alsoInstalled.length > 0
					? ` with ${result.alsoInstalled.join(" and ")}`
					: ""
			}`,
			metadata: {
				alsoInstalled: result.alsoInstalled,
				catalogId,
				files: result.files,
				version: result.version,
			},
			serverId,
			type: "mods.install",
			userId: user.id,
		});
		return c.json(result);
	});

	app.post("/:id/source-mods/catalog/remove", async (c) => {
		const { user } = c.var;
		const { server, serverId } = await serverFor(c, "mods");
		const target = requireTarget(server);
		const { catalogId } = await readJson(c, RemoveSourceCatalogInputSchema);
		charge(user.id, 2);
		const result = await removeCatalogPlugin(
			{ hub, serverId, upstream },
			target,
			catalogId
		);
		await logActivity({
			message: `Removed ${result.name}`,
			metadata: { catalogId, removed: result.removed },
			serverId,
			type: "mods.remove",
			userId: user.id,
		});
		return c.json({ ok: true });
	});

	const pluginChange = async (
		c: Parameters<typeof serverFor>[0]
	): Promise<{
		serverId: string;
		target: SourceModTarget;
		userId: string;
	}> => {
		const { user } = c.var;
		const { server, serverId } = await serverFor(c, "mods");
		const target = requireTarget(server);
		charge(user.id);
		return { serverId, target, userId: user.id };
	};

	app.post("/:id/source-mods/plugins/toggle", async (c) => {
		const { serverId, target, userId } = await pluginChange(c);
		const input = await readJson(c, ToggleSourcePluginInputSchema);
		await togglePlugin({ hub, serverId, upstream }, target, input);
		await logActivity({
			message: `${input.disabled ? "Switched off" : "Switched on"} ${input.name}`,
			metadata: { disabled: input.disabled, name: input.name },
			serverId,
			type: "mods.toggle",
			userId,
		});
		return c.json({ ok: true });
	});

	app.post("/:id/source-mods/plugins/remove", async (c) => {
		const { serverId, target, userId } = await pluginChange(c);
		const { name } = await readJson(c, SourcePluginNameInputSchema);
		await removePlugin({ hub, serverId, upstream }, target, name);
		await logActivity({
			message: `Removed ${name}`,
			metadata: { name },
			serverId,
			type: "mods.remove",
			userId,
		});
		return c.json({ ok: true });
	});

	app.post("/:id/source-mods/plugins/refresh", async (c) => {
		const { serverId, target } = await pluginChange(c);
		return c.json({
			refreshed: await refreshPlugins({ hub, serverId, upstream }, target),
		});
	});

	app.get("/:id/source-mods/admins", async (c) => {
		const { server, serverId } = await serverFor(c, "mods");
		const target = requireTarget(server);
		return c.json(await readAdmins({ hub, serverId, upstream }, target));
	});

	app.put("/:id/source-mods/admins", async (c) => {
		const { serverId, target, userId } = await pluginChange(c);
		const { admins } = await readJson(c, SaveSourceAdminsInputSchema);
		const result = await saveAdmins(
			{ hub, serverId, upstream },
			target,
			admins
		);
		await logActivity({
			message: `Saved the game admins (${admins.length})`,
			metadata: { admins: admins.map((admin) => admin.steamId64) },
			serverId,
			type: "mods.admins",
			userId,
		});
		return c.json(result);
	});

	return app;
}
