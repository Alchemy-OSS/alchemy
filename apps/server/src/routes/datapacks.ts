import {
	DatapackSearchQuerySchema,
	datapackFacets,
	datapackUnsupportedReason,
	InstallDatapackInputSchema,
	RemoveDatapackInputSchema,
} from "@alchemy/shared/datapacks";
import { Hono } from "hono";

import { tooManyRequests } from "../lib/errors";
import { extendRequestTimeout } from "../lib/request-timeout";
import { readJson, readQuery } from "../lib/validate";
import { serverFor } from "../services/access";
import { logActivity } from "../services/activity";
import {
	datapackTargetOf,
	datapackVersions,
	installDatapack,
	listInstalledDatapacks,
	planDatapackInstall,
	removeDatapack,
	requireDatapackTarget,
} from "../services/datapacks";
import { requireUser } from "../services/session";
import { rpcTimeoutFor } from "../tunnel/rpc";
import type { AppDeps, AppEnv } from "../types";

const PROJECT_PARAM = /^[\w.-]{1,64}$/;

/**
 * Parity gap 21: Modrinth datapacks for Minecraft Java, into the active
 * world's `datapacks` folder. Same permission (`mods`) and file rate limit
 * as the mods installer. Contract in `@alchemy/shared/datapacks`.
 */
export function createDatapackRoutes(deps: AppDeps) {
	const { hub, modrinth } = deps;
	const app = new Hono<AppEnv>();
	app.use("*", requireUser(deps));

	app.get("/:id/datapacks", async (c) => {
		const { server, serverId } = await serverFor(c, "mods");
		const target = await datapackTargetOf(modrinth, server);
		if (!target) {
			return c.json({
				datapacks: [],
				reason: datapackUnsupportedReason(server.gameId),
				target: null,
			});
		}
		const datapacks = await listInstalledDatapacks(
			{ hub, modrinth, serverId },
			target
		);
		return c.json({ datapacks, reason: null, target });
	});

	app.get("/:id/datapacks/search", async (c) => {
		const { server } = await serverFor(c, "mods");
		const target = await requireDatapackTarget(modrinth, server);
		const query = readQuery(c, DatapackSearchQuerySchema);
		const result = await modrinth.search(
			{ facets: datapackFacets(target) },
			query
		);
		return c.json({ ...result, target });
	});

	app.get("/:id/datapacks/projects/:projectId/versions", async (c) => {
		const { server } = await serverFor(c, "mods");
		const target = await requireDatapackTarget(modrinth, server);
		const projectId = c.req.param("projectId");
		if (!PROJECT_PARAM.test(projectId)) {
			return c.json({ versions: [] });
		}
		return c.json({
			versions: await datapackVersions(modrinth, projectId, target),
		});
	});

	app.post("/:id/datapacks/install", async (c) => {
		const { user } = c.var;
		const { server, serverId } = await serverFor(c, "mods");
		const target = await requireDatapackTarget(modrinth, server);
		const input = await readJson(c, InstallDatapackInputSchema);
		const wait = deps.limits.files.take(user.id, 2);
		if (wait > 0) {
			throw tooManyRequests(wait);
		}
		const plan = await planDatapackInstall(modrinth, target, input);
		extendRequestTimeout(c, rpcTimeoutFor("fs.pull"));
		const datapack = await installDatapack(
			{ hub, serverId, userId: user.id },
			plan
		);
		await logActivity({
			message: `${plan.replaces ? "Updated" : "Installed"} datapack ${plan.projectTitle} ${plan.version.versionNumber}`,
			metadata: {
				path: plan.path,
				projectId: plan.version.projectId,
				replaces: plan.replaces,
				versionId: plan.version.id,
			},
			serverId,
			type: "mods.datapack.install",
			userId: user.id,
		});
		return c.json({ datapack, reloadRequired: true });
	});

	app.post("/:id/datapacks/remove", async (c) => {
		const { user } = c.var;
		const { server, serverId } = await serverFor(c, "mods");
		const target = await requireDatapackTarget(modrinth, server);
		const { fileName } = await readJson(c, RemoveDatapackInputSchema);
		const wait = deps.limits.files.take(user.id);
		if (wait > 0) {
			throw tooManyRequests(wait);
		}
		const path = await removeDatapack({ hub, serverId }, target, fileName);
		await logActivity({
			message: `Removed datapack ${fileName}`,
			metadata: { path },
			serverId,
			type: "mods.datapack.remove",
			userId: user.id,
		});
		return c.json({ ok: true });
	});

	return app;
}
