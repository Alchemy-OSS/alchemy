import { isAdopted } from "@alchemy/db/adopted";
import { isObjectIdString } from "@alchemy/db/ids";
import {
	GameServer,
	type GameServerAdopted,
	type GameServerFields,
} from "@alchemy/db/models/game-server.model";
import {
	fillGeneratedSecrets,
	mergeVariables,
	validateNewVariables,
} from "@alchemy/db/variables";
import type {
	AdoptServerInput,
	AdoptServerResponse,
	DetachServerResponse,
} from "@alchemy/shared/adopted-servers";
import { getGame } from "@alchemy/shared/games";
import type { QueryFilter } from "mongoose";

import { badRequest, conflict, notFound } from "../lib/errors";
import { createLogger } from "../lib/logger";
import { generateAgentToken, hashToken } from "../lib/tokens";
import { insertWithUniqueSlug } from "../routes/server-create-guard";
import type { AppDeps } from "../types";
import { accountEvent } from "./account-events";
import { logActivity } from "./activity";
import { RELEASED_NAMES, removeCollaboration } from "./server-delete";
import { eulaRequired } from "./server-rules";
import { findUser } from "./users";

/**
 * Adopting and detaching servers (#55), for `routes/admin-adopted.ts`.
 * Adopting stores a record for a machine that already runs the game: no
 * job, no checkout, no billing. The agent token is made here, only its hash
 * is kept, and the server turns active when that agent says hello.
 * Detaching forgets the record and revokes the token; Alchemy never touches
 * the machine, its files or any bill.
 */

const log = createLogger("adopted-servers");

/** Status message until the hand-installed agent first connects. */
export const ADOPTED_WAITING_MESSAGE = "Waiting for the agent to connect";

/** Code of the 409 for a detach of a server that is not adopted. */
export const NOT_ADOPTED_CODE = "not_adopted";

/** Code of the 409 when a live server already has the address. */
export const ADDRESS_IN_USE_CODE = "address_in_use";

/** Statuses of a server that is gone or going. */
const GONE = ["deleted", "deleting"];

/** The `adopted` record of a new adoption. */
function adoptionRecord(
	input: AdoptServerInput,
	by: string,
	keyId: string | null
): GameServerAdopted {
	return {
		at: new Date(),
		by,
		...(keyId ? { byKeyId: keyId } : {}),
		...(input.fileOwner ? { fileOwner: input.fileOwner } : {}),
		...(input.note ? { note: input.note } : {}),
		...(input.ports?.length ? { ports: input.ports } : {}),
		...(input.region ? { region: input.region } : {}),
		unit: input.unit,
	};
}

/**
 * Store an adopted server for `input.ownerUserId` and make its agent
 * token. Returns the token once. Queues nothing. `keyId` is the API key of
 * the request (null for a session); the record keeps it.
 */
export async function adoptServer(
	operator: { email?: string | null; id: string },
	input: AdoptServerInput,
	keyId: string | null
): Promise<AdoptServerResponse> {
	const game = getGame(input.gameId);
	if (!game) {
		throw badRequest("Unknown game");
	}
	if (game.eula && input.acceptEula !== true) {
		throw eulaRequired(game, 400);
	}
	const issues = validateNewVariables(game, input.variables);
	if (issues.length > 0) {
		throw badRequest("Invalid variables", issues);
	}
	if (!(await findUser(input.ownerUserId))) {
		throw badRequest("No account has that id");
	}
	const sameAddress: Record<string, unknown> = {
		ipv4: input.ipv4,
		status: { $nin: GONE },
	};
	const taken = await GameServer.exists(
		sameAddress as QueryFilter<GameServerFields>
	).exec();
	if (taken) {
		throw conflict(
			"Another server already has this address",
			ADDRESS_IN_USE_CODE
		);
	}
	const by = operator.email || operator.id;
	const agentToken = generateAgentToken();
	const server = await insertWithUniqueSlug({
		adopted: adoptionRecord(input, by, keyId),
		agentTokenHash: hashToken(agentToken),
		// Never asleep, never woken: the machine's own unit runs the game.
		autoHibernate: { enabled: false, idleMinutes: 15 },
		autoWake: { enabled: false },
		billing: { mode: "free" },
		desiredState: "running",
		...(game.eula
			? { eula: { acceptedAt: new Date(), acceptedBy: operator.id } }
			: {}),
		gameId: game.id,
		// The address, so the agent's hello never shows the machine's name.
		hostname: input.ipv4,
		ipv4: input.ipv4,
		location: input.location,
		name: input.name,
		planId: input.planId ?? game.recommendedPlan,
		staticIp: false,
		// The agent's hello turns it active (`helloUpdate`).
		status: "unreachable",
		statusMessage: ADOPTED_WAITING_MESSAGE,
		userId: input.ownerUserId,
		variables: fillGeneratedSecrets(
			game,
			mergeVariables(game.id, {}, input.variables)
		).variables,
	});
	const serverId = server._id.toString();
	await logActivity({
		message: `Server "${server.name}" adopted (${game.shortName}, run by ${input.unit})`,
		metadata: { adoptedBy: by, unit: input.unit },
		serverId,
		type: "server.adopted",
		userId: operator.id,
	});
	log.info("server adopted", { by, keyId, serverId });
	return { agentToken, serverId };
}

/**
 * Forget an adopted server: revoke its agent token, close its tunnel and
 * soft-delete the record. No job, no billing call: the machine and its
 * files are left alone. 404 for an unknown or deleted server, 409 for one
 * that is not adopted (those are deleted the usual way). An API key
 * (`keyId`) gets 404 for every server it did not adopt itself.
 */
export async function detachServer(
	deps: Pick<AppDeps, "bus" | "hub" | "queue" | "store">,
	operator: { email?: string | null; id: string },
	serverId: string,
	keyId: string | null
): Promise<DetachServerResponse> {
	const server = isObjectIdString(serverId)
		? await GameServer.findById(serverId).exec()
		: null;
	if (!server || server.status === "deleted") {
		throw notFound("Server not found");
	}
	if (keyId && server.adopted?.byKeyId !== keyId) {
		throw notFound("Server not found");
	}
	if (!isAdopted(server)) {
		throw conflict("Only an adopted server can be detached", NOT_ADOPTED_CODE);
	}
	const detached = await deps.store.update(
		serverId,
		{
			$push: { accountEvents: accountEvent("server.deleted", server.userId) },
			$set: {
				...RELEASED_NAMES,
				agentConnected: false,
				agentTokenHash: null,
				agentTokenHashNext: null,
				deletedAt: new Date(),
				desiredState: "deleted",
				status: "deleted",
				statusMessage: null,
			},
			$unset: { subdomain: "" },
		},
		{
			adopted: { $ne: null },
			status: { $ne: "deleted" },
			...(keyId ? { "adopted.byKeyId": keyId } : {}),
		}
	);
	if (!detached) {
		throw notFound("Server not found");
	}
	// No job was ever allowed; a stray old one must not run either.
	await deps.queue.cancelQueued(serverId, "Server detached");
	deps.hub.disconnect(serverId, "Server detached");
	deps.bus.publishPublicStatusChange([server.subdomain]);
	await removeCollaboration(deps, serverId);
	const by = operator.email || operator.id;
	await logActivity({
		message: `Server "${server.name}" detached; its machine was left as it is`,
		metadata: { detachedBy: by },
		serverId,
		type: "server.detached",
		userId: operator.id,
	});
	log.info("server detached", { by, keyId, serverId });
	return { detached: true, serverId };
}
