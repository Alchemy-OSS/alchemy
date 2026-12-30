import { randomBytes } from "node:crypto";
import { isAdopted } from "@alchemy/db/adopted";
import { connectAddress } from "@alchemy/db/dto";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import { WakeLink } from "@alchemy/db/models/wake-link.model";
import {
	WAKE_LINK_WEB_PATH,
	type WakeLinkDto,
	type WakeLinkStatusDto,
	WakeLinkTokenSchema,
} from "@alchemy/shared/wake-link";

import { assertNotAdopted } from "../lib/adopted";
import { notFound } from "../lib/errors";
import { startsSwitchFor } from "../lib/starts-paused";
import { wakeDisabledReason } from "../routes/waker";
import type { AppDeps } from "../types";
import { publicState } from "./public-state";

const TOKEN_BYTES = 16;
const NO_LINK: WakeLinkDto = { createdAt: null, url: null };

type LinkDeps = Pick<AppDeps, "billing" | "config" | "turnstile">;

const toDto = (
	deps: Pick<AppDeps, "config">,
	link: { createdAt: Date; token: string } | null
): WakeLinkDto =>
	link
		? {
				createdAt: link.createdAt.toISOString(),
				url: `${deps.config.publicWebUrl}${WAKE_LINK_WEB_PATH}/${link.token}`,
			}
		: NO_LINK;

export async function wakeLinkOf(
	deps: Pick<AppDeps, "config">,
	server: GameServerDoc
): Promise<WakeLinkDto> {
	return toDto(
		deps,
		await WakeLink.findOne({ ownerId: server.userId, serverId: server._id })
			.lean()
			.exec()
	);
}

/** A new link for the server; the one it had stops working. */
export async function createWakeLink(
	deps: Pick<AppDeps, "config">,
	server: GameServerDoc
): Promise<WakeLinkDto> {
	assertNotAdopted(server, "be woken");
	const link = await WakeLink.findOneAndUpdate(
		{ serverId: server._id },
		{
			$set: {
				createdAt: new Date(),
				ownerId: server.userId,
				token: randomBytes(TOKEN_BYTES).toString("base64url"),
			},
		},
		{ returnDocument: "after", upsert: true }
	)
		.lean()
		.exec();
	return toDto(deps, link);
}

/** Turn the link off. True when there was one. */
export async function removeWakeLink(server: {
	_id: GameServerDoc["_id"];
}): Promise<boolean> {
	const { deletedCount } = await WakeLink.deleteOne({
		serverId: server._id,
	}).exec();
	return deletedCount > 0;
}

/** The server behind a token; every miss is the same 404. */
export async function serverOfWakeLink(
	token: string | undefined
): Promise<GameServerDoc> {
	const parsed = WakeLinkTokenSchema.safeParse(token);
	const link = parsed.success
		? await WakeLink.findOne({ token: parsed.data }).lean().exec()
		: null;
	const server = link
		? await GameServer.findOne({
				_id: link.serverId,
				machineGoneAt: null,
				status: { $nin: ["deleted", "deleting"] },
				// #49: a link of the old owner must not wake it for the new one.
				userId: link.ownerId,
			}).exec()
		: null;
	if (!server) {
		throw notFound("This wake link does not work any more");
	}
	return server;
}

/**
 * Whether the link may wake the server now. Wake on join
 * (`autoWake`) is another switch, so it does not matter here; `queueWake`
 * checks the rest (trial hours, credit, unpaid storage) again.
 */
function canWake(deps: LinkDeps, server: GameServerDoc): boolean {
	const reason = wakeDisabledReason(server, deps.billing);
	return (
		server.status === "hibernated" &&
		!isAdopted(server) &&
		!startsSwitchFor(deps.config, server).startsPaused &&
		(reason === null || reason === "auto_wake_off") &&
		deps.billing.canRun(server)
	);
}

export function wakeLinkStatus(
	deps: LinkDeps,
	server: GameServerDoc
): WakeLinkStatusDto {
	return {
		connectAddress: connectAddress(server, { dnsZone: deps.config.dnsZone }),
		gameId: server.gameId,
		name: server.name,
		state: publicState(server),
		wake: {
			available: canWake(deps, server),
			requiresTurnstile: deps.turnstile.enabled,
		},
	};
}
