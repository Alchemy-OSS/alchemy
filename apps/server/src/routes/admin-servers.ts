import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import {
	fillGeneratedSecrets,
	mergeVariables,
	validateNewVariables,
} from "@alchemy/db/variables";
import {
	ADMIN_SERVER_PROVIDER_LABELS,
	AdminCreateServerInputSchema,
	type AdminServerOptions,
} from "@alchemy/shared/admin-servers";
import { planSupportsGame } from "@alchemy/shared/plans";
import type { Hono, MiddlewareHandler } from "hono";

import { badRequest, conflict, forbidden } from "../lib/errors";
import { gameForNewServer } from "../lib/game-rules";
import { readJson } from "../lib/validate";
import { assertConsent } from "../services/account-state";
import { logActivity } from "../services/activity";
import { eulaRequired } from "../services/server-rules";
import type { AppDeps, AppEnv } from "../types";
import { insertWithUniqueSlug } from "./server-create-guard";
import { assertJavaRuntimeUsable } from "./servers";

const NONE: AdminServerOptions = { providers: [] };

/** Code of the 409 a create gets at the `ADMIN_SERVERS_MAX` cap. */
export const ADMIN_SERVERS_MAX_CODE = "admin_servers_max";

/**
 * 409 when `max` complimentary servers (not deleted) already exist, next to
 * `inserted` ones this create has just stored.
 */
export async function assertUnderAdminServersMax(
	max: number,
	inserted = 0
): Promise<void> {
	const counted = await GameServer.countDocuments({
		complimentary: { $ne: null },
		status: { $ne: "deleted" },
	}).exec();
	const live = counted - inserted;
	if (live >= max) {
		throw conflict(
			`${live} complimentary servers exist and ADMIN_SERVERS_MAX allows ${max}. Delete one before creating another.`,
			ADMIN_SERVERS_MAX_CODE
		);
	}
}

/** Code of the 409 a key gets at the limit of its own scope. */
export const KEY_SERVERS_MAX_CODE = "api_key_servers_max";

/**
 * An API key passes only with `createServers` in its scope: an operator's
 * other keys, also one for all servers, cannot create. Sessions pass.
 */
export const keyCreatesServers: MiddlewareHandler<AppEnv> = async (c, next) => {
	const scope = c.var.principal?.scope;
	if (scope && !scope.createServers) {
		throw forbidden("This API key cannot create servers");
	}
	await next();
};

/** 409 when the key's servers (not deleted) reach the limit in its scope. */
async function assertUnderKeyMax(
	keyId: string,
	max: number,
	inserted: number
): Promise<void> {
	const counted = await GameServer.countDocuments({
		"complimentary.createdByKeyId": keyId,
		status: { $ne: "deleted" },
	}).exec();
	const live = counted - inserted;
	if (live >= max) {
		throw conflict(
			`This API key has ${live} servers and may have ${max}. Delete one before creating another.`,
			KEY_SERVERS_MAX_CODE
		);
	}
}

/**
 * Runs this process's creates one after another, so that of requests sent
 * at the same moment the first ones win. Creates in another process are
 * caught by the count after the insert ({@link insertUnderLimits}).
 */
function oneAtATime() {
	let last: Promise<unknown> = Promise.resolve();
	return <T>(work: () => Promise<T>): Promise<T> => {
		const next = last.then(work, work);
		last = next.catch(() => undefined);
		return next;
	};
}

/**
 * Stores a server within the limits: counted before the insert and again
 * after it, when every create that could have passed at the same moment is
 * stored too. One that finds itself over a limit takes its server back
 * before anything is built (two at once may both give up; neither goes over).
 */
export async function insertUnderLimits(
	assertUnderLimits: (inserted: number) => Promise<void>,
	insert: () => Promise<GameServerDoc>
): Promise<GameServerDoc> {
	await assertUnderLimits(0);
	const server = await insert();
	try {
		await assertUnderLimits(1);
	} catch (error) {
		await GameServer.deleteOne({ _id: server._id }).exec();
		throw error;
	}
	return server;
}

/**
 * Complimentary servers, on the operator-only `/api/admin` routes (403 for
 * everyone else, checked on the server: `createAdminRoutes`). A create skips checkout, billing,
 * the per-account server cap and the sellable-plan rules: the operator
 * picks a provider, region and size; the server is stored with
 * `billing.mode` "free" and a `complimentary` record, owned by the
 * operator, and is stopped and deleted like any other server. A create
 * with an API key also records the key, which then reaches that server and
 * no other.
 */
export function mountAdminServers(app: Hono<AppEnv>, deps: AppDeps): void {
	const inTurn = oneAtATime();
	app.get("/servers/options", async (c) =>
		c.json(deps.adminServers ? await deps.adminServers.catalog.list() : NONE)
	);

	app.post("/servers", async (c) => {
		const { user } = c.var;
		// Never paused (`startsSwitchFor`): the operator's own cloud, no billing.
		const input = await readJson(c, AdminCreateServerInputSchema);
		await assertConsent(user.id);
		const catalog = deps.adminServers?.catalog;
		if (!catalog) {
			throw badRequest("No provider is set up for complimentary servers");
		}
		const key = c.var.principal?.keyId ? c.var.principal : null;
		const assertUnderLimits = async (inserted: number) => {
			await assertUnderAdminServersMax(deps.config.adminServers.max, inserted);
			if (key?.keyId) {
				const max = key.scope?.createServers?.max ?? 0;
				await assertUnderKeyMax(key.keyId, max, inserted);
			}
		};
		// Before the provider is asked, and again around the insert.
		await assertUnderLimits(0);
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
		const issues = validateNewVariables(game, input.variables);
		if (issues.length > 0) {
			throw badRequest("Invalid variables", issues);
		}
		assertJavaRuntimeUsable(game, input.variables, input.variables);
		const insert = () =>
			insertWithUniqueSlug({
				autoWake: { enabled: false },
				billing: { mode: "free" },
				complimentary: {
					createdAt: new Date(),
					createdBy: user.email || user.id,
					...(key?.keyId ? { createdByKeyId: key.keyId } : {}),
					// Nothing is open before its machine exists, and that starts closed.
					...(input.inbound === "closed"
						? { appliedInbound: input.inbound, inbound: input.inbound }
						: {}),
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
		const server = await inTurn(() =>
			insertUnderLimits(assertUnderLimits, insert)
		);
		const serverId = server._id.toString();
		await logActivity({
			message: `Complimentary server "${server.name}" created (${game.shortName}, ${ADMIN_SERVER_PROVIDER_LABELS[choice.provider]} ${choice.size.id} in ${choice.region}${input.inbound === "closed" ? ", closed to players" : ""})`,
			metadata: {
				...(input.inbound === "closed" ? { inbound: input.inbound } : {}),
				provider: choice.provider,
				region: choice.region,
			},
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
