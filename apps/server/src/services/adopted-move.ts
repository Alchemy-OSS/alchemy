import { isAdopted } from "@alchemy/db/adopted";
import { isObjectIdString } from "@alchemy/db/ids";
import {
	GameServer,
	type GameServerDoc,
	type GameServerFields,
} from "@alchemy/db/models/game-server.model";
import type {
	MoveAdoptedServerInput,
	MoveAdoptedServerResponse,
} from "@alchemy/shared/adopted-servers";
import type { QueryFilter } from "mongoose";

import { conflict, notFound } from "../lib/errors";
import type { AppDeps } from "../types";
import { logActivity } from "./activity";
import { ADDRESS_IN_USE_CODE, NOT_ADOPTED_CODE } from "./adopted-servers";

/**
 * The new address and place of an adopted server whose machine its operator
 * moved (#55), for `routes/admin-adopted.ts`. Alchemy does not run that
 * machine, so nothing else tells it: the panel kept the old address and
 * city. Only the record changes, never the machine.
 */

/** Statuses of a server that is gone or going. */
const GONE: GameServerFields["status"][] = ["deleted", "deleting"];

/** Whether another live server has the address. */
async function addressTaken(serverId: string, ipv4: string): Promise<boolean> {
	const other: Record<string, unknown> = {
		_id: { $ne: serverId },
		ipv4,
		status: { $nin: GONE },
	};
	const taken = await GameServer.exists(
		other as QueryFilter<GameServerFields>
	).exec();
	return taken !== null;
}

/** The fields to store; the shown name follows only when it was the address. */
function movedFields(
	server: Pick<GameServerDoc, "hostname" | "ipv4">,
	input: MoveAdoptedServerInput
): Record<string, string> {
	const { ipv4, location, region } = input;
	return {
		...(ipv4 ? { ipv4 } : {}),
		...(ipv4 && (!server.hostname || server.hostname === server.ipv4)
			? { hostname: ipv4 }
			: {}),
		...(location ? { location } : {}),
		...(region ? { "adopted.region": region } : {}),
	};
}

/**
 * Store where an adopted server's machine is now. 404 for an unknown or
 * deleted server, 409 for one that is not adopted or when another live
 * server has the address. Queues nothing.
 */
export async function moveAdoptedServer(
	deps: Pick<AppDeps, "bus" | "store">,
	operator: { email?: string | null; id: string },
	serverId: string,
	input: MoveAdoptedServerInput
): Promise<MoveAdoptedServerResponse> {
	const server = isObjectIdString(serverId)
		? await GameServer.findById(serverId).exec()
		: null;
	if (!server || GONE.includes(server.status)) {
		throw notFound("Server not found");
	}
	if (!isAdopted(server)) {
		throw conflict(
			"Only an adopted server's address can be set by hand",
			NOT_ADOPTED_CODE
		);
	}
	if (input.ipv4 && (await addressTaken(serverId, input.ipv4))) {
		throw conflict(
			"Another server already has this address",
			ADDRESS_IN_USE_CODE
		);
	}
	const moved = await deps.store.update(
		serverId,
		{ $set: movedFields(server, input) },
		{ adopted: { $ne: null }, status: { $nin: GONE } }
	);
	if (!moved) {
		throw notFound("Server not found");
	}
	deps.bus.publishPublicStatusChange([moved.subdomain]);
	await logActivity({
		message: `Address or region of "${moved.name}" changed by hand`,
		metadata: { ...input, movedBy: operator.email || operator.id },
		serverId,
		type: "server.adopted_moved",
		userId: operator.id,
	});
	return { ipv4: moved.ipv4 ?? null, location: moved.location, serverId };
}
