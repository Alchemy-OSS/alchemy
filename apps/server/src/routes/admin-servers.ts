import { GameServer } from "@alchemy/db/models/game-server.model";
import {
	fillGeneratedSecrets,
	mergeVariables,
	validateVariables,
} from "@alchemy/db/variables";
import {
	ADMIN_SERVER_PROVIDER_LABELS,
	AdminCreateServerInputSchema,
	type AdminServerOptions,
} from "@alchemy/shared/admin-servers";
import { planSupportsGame } from "@alchemy/shared/plans";
import type { Hono } from "hono";

import { badRequest, conflict } from "../lib/errors";
import { gameForNewServer } from "../lib/game-rules";
import { readJson } from "../lib/validate";
import { assertAccountScope } from "../services/access";
import { assertConsent } from "../services/account-state";
import { logActivity } from "../services/activity";
import { eulaRequired } from "../services/server-rules";
import type { AppDeps, AppEnv } from "../types";
import { assertJavaRuntimeUsable, insertWithUniqueSlug } from "./servers";

const NONE: AdminServerOptions = { providers: [] };

/** Code of the 409 a create gets at the `ADMIN_SERVERS_MAX` cap. */
export const ADMIN_SERVERS_MAX_CODE = "admin_servers_max";

/** 409 when `max` complimentary servers (not deleted) already exist. */
export async function assertUnderAdminServersMax(max: number): Promise<void> {
	const live = await GameServer.countDocuments({
		complimentary: { $ne: null },
		status: { $ne: "deleted" },
	}).exec();
	if (live >= max) {
		throw conflict(
			`${live} complimentary servers exist and ADMIN_SERVERS_MAX allows ${max}. Delete one before creating another.`,
			ADMIN_SERVERS_MAX_CODE
		);
	}
}

/**
 * Complimentary servers, on the operator-only `/api/admin` routes (403 for
 * everyone else, checked on the server: `createAdminRoutes`). A create skips checkout, billing,
 * the per-account server cap and the sellable-plan rules: the operator
 * picks a provider, region and size; the server is stored with
 * `billing.mode` "free" and a `complimentary` record, owned by the
 * operator, and is stopped and deleted like any other server.
 */
export function mountAdminServers(app: Hono<AppEnv>, deps: AppDeps): void {
	app.get("/servers/options", async (c) =>
		c.json(deps.adminServers ? await deps.adminServers.catalog.list() : NONE)
	);

	app.post("/servers", async (c) => {
		const { user } = c.var;
		// Never paused (`startsSwitchFor`): the operator's own cloud, no billing.
		assertAccountScope(c.var.principal?.scope, "create servers");
		const input = await readJson(c, AdminCreateServerInputSchema);
		await assertConsent(user.id);
		const catalog = deps.adminServers?.catalog;
		if (!catalog) {
			throw badRequest("No provider is set up for complimentary servers");
		}
		await assertUnderAdminServersMax(deps.config.adminServers.max);
		const choice = await catalog.choose(input);
		const game = gameForNewServer(input.gameId);
		if (!game) {
			throw badRequest("Unknown game");
		}
		if (!planSupportsGame(choice.plan, game)) {
			throw badRequest(
				`${choice.size.id} does not have enough memory for ${game.name}`
			);
		}
		if (game.eula && input.acceptEula !== true) {
			throw eulaRequired(game, 400);
		}
		const issues = validateVariables(game, input.variables);
		if (issues.length > 0) {
			throw badRequest("Invalid variables", issues);
		}
		assertJavaRuntimeUsable(game, input.variables, input.variables);
		const server = await insertWithUniqueSlug({
			autoWake: { enabled: false },
			billing: { mode: "free" },
			complimentary: {
				createdAt: new Date(),
				createdBy: user.email || user.id,
				provider: choice.provider,
				region: choice.region,
				size: choice.size.id,
				vcpu: choice.size.vcpu,
			},
			desiredState: "running",
			...(game.eula
				? { eula: { acceptedAt: new Date(), acceptedBy: user.id } }
				: {}),
			gameId: game.id,
			location: choice.location,
			name: input.name,
			planId: choice.plan.id,
			staticIp: false,
			status: "queued",
			statusMessage: "Queued for provisioning",
			userId: user.id,
			variables: fillGeneratedSecrets(
				game,
				mergeVariables(game.id, {}, input.variables)
			).variables,
		});
		const serverId = server._id.toString();
		await logActivity({
			message: `Complimentary server "${server.name}" created (${game.shortName}, ${ADMIN_SERVER_PROVIDER_LABELS[choice.provider]} ${choice.size.id} in ${choice.region})`,
			metadata: { provider: choice.provider, region: choice.region },
			serverId,
			type: "server.created",
			userId: user.id,
		});
		if (game.eula) {
			await logActivity({
				message: `${game.eula.name} accepted`,
				metadata: { url: game.eula.url },
				serverId,
				type: "server.eula_accepted",
				userId: user.id,
			});
		}
		await deps.queue.enqueue(serverId, "deploy");
		return c.json({ checkoutUrl: null, server: deps.store.toDto(server) }, 201);
	});
}
