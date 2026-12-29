import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import {
	FLEX_IDLE_MINUTES,
	FLEX_SIZES,
	type FlexCreateInput,
	type FlexSize,
	flexSizesFor,
} from "@alchemy/shared/flex";
import { type GameDefinition, gameCountsPlayers } from "@alchemy/shared/games";
import { LOCATIONS } from "@alchemy/shared/locations";

import { ApiHttpError, badRequest } from "../lib/errors";
import { assertStartsAllowed } from "../lib/starts-paused";
import { newServerFields } from "../routes/new-server-fields";
import {
	type CreateIntent,
	createdWithKey,
	insertWithUniqueSlug,
	oneCreateAtATime,
} from "../routes/server-create-guard";
import { logCreated } from "../routes/server-created-activity";
import { resolveCreateInput } from "../routes/servers";
import { assertConsent } from "../services/account-state";
import {
	assertRoomForServer,
	countOwnedServers,
	serverLimitFor,
} from "../services/server-limit";
import { capacityUnavailable } from "../services/server-rules";
import type { AppDeps } from "../types";
import { newFlexLedger } from "./ledger";

/** Flex creates read no plan product: the hours are paid in credits. */
const NO_PLAN_PRODUCT = {
	enabled: false,
	mode: "disabled",
	productIdForPlan: () => null,
	productIdForServer: () => null,
} as const;

const flexUnavailable = (message: string): ApiHttpError =>
	new ApiHttpError(503, "flex_unavailable", message);

/** The size asked for, if it is sold at the location and its host is live. */
function soldSize(input: FlexCreateInput): FlexSize {
	const size = FLEX_SIZES[input.sizeId];
	if (!flexSizesFor(input.location).some((sold) => sold.id === size.id)) {
		throw badRequest(
			`This Flex size is not sold in ${LOCATIONS[input.location].city}`
		);
	}
	if (size.host !== "hetzner-cloud") {
		throw flexUnavailable(
			"Flex servers in this region are not available yet; pick a European location"
		);
	}
	return size;
}

/**
 * A Flex server is paid by the hour because it sleeps when nobody plays. A
 * game that does not report its players never sleeps on idle, so its owner
 * would pay for every hour: refused, an always-on plan fits it.
 */
export function assertFlexGame(
	game: Pick<GameDefinition, "family" | "query" | "shortName">
): void {
	if (!gameCountsPlayers(game)) {
		throw badRequest(
			`${game.shortName} does not report how many players are online, so a Flex server could not sleep when it is empty. Pick a monthly plan for this game`
		);
	}
}

const refusalError = (refusal: { code: string; message: string }) =>
	new ApiHttpError(
		refusal.code === "credits_empty" ? 402 : 503,
		refusal.code,
		refusal.message
	);

export interface FlexCreateRequest {
	input: FlexCreateInput;
	/** The request's `Idempotency-Key` and body hash, when it had one. */
	intent: CreateIntent | null;
	userId: string;
}

/**
 * A new Flex server (issue #117): sold only where its size is, on a paid
 * host (Hetzner Cloud CX in the EU; the OVH Public Cloud size of the US
 * and Singapore is refused until its host driver exists). The owner's
 * credit must cover the first hour, which is charged before the deploy
 * is queued; a refused charge removes the new record again.
 */
export async function createFlexServer(
	deps: AppDeps,
	request: FlexCreateRequest
): Promise<{ created: boolean; server: GameServerDoc }> {
	const { config, flex, queue } = deps;
	const { input, intent, userId } = request;
	return await oneCreateAtATime(userId, async () => {
		const replay = await createdWithKey(userId, intent);
		if (replay) {
			return { created: false, server: replay };
		}
		const placer = deps.paidHosts?.placer ?? null;
		if (!(flex && placer)) {
			throw flexUnavailable("Flex servers are not available on this API");
		}
		assertStartsAllowed(config);
		const size = soldSize(input);
		const createInput = {
			...input,
			planId: size.planId,
			staticIp: false,
			trial: false,
		};
		const [, count, limit] = await Promise.all([
			assertConsent(userId),
			countOwnedServers(userId),
			serverLimitFor(userId, config),
		]);
		const { game, plan } = resolveCreateInput(
			createInput,
			NO_PLAN_PRODUCT,
			config
		);
		assertFlexGame(game);
		assertRoomForServer(count, limit);
		const now = new Date();
		const ledger = newFlexLedger(size.id, now);
		// Nothing is placed or written for an owner who cannot pay the hour.
		const refusal = await flex.billing.refusalFor({ flex: ledger, userId });
		if (refusal) {
			throw refusalError(refusal);
		}
		const host = await placer.place({
			location: input.location,
			planId: plan.id,
		});
		// The hour is priced for this host's size: no other provider stands in.
		if (host?.provider !== size.host) {
			throw capacityUnavailable({
				location: input.location,
				planId: plan.id,
				reason: "sold_out",
			});
		}
		const { fields } = await newServerFields(
			{ ...deps, billing: NO_PLAN_PRODUCT },
			createInput,
			game,
			plan,
			userId
		);
		const billing = { flex: ledger, mode: "free" as const };
		const server = await insertWithUniqueSlug({
			...fields,
			autoHibernate: { enabled: true, idleMinutes: FLEX_IDLE_MINUTES.default },
			autoWake: { enabled: game.wakeOnConnect },
			billing,
			host,
			...intent,
			status: "queued",
			statusMessage: "Queued for provisioning",
		});
		try {
			await flex.payFirstHour(server);
		} catch (error) {
			await GameServer.deleteOne({ _id: server._id }).exec();
			throw error;
		}
		deps.capacity.invalidate();
		await logCreated(server, game, plan, createInput, userId);
		await queue.enqueue(server._id.toString(), "deploy");
		return { created: true, server };
	});
}
