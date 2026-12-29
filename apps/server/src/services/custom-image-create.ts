import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import type { CreateCustomImageServerInput } from "@alchemy/shared/custom-image-create";
import { STEAM_RUNNER_ENV } from "@alchemy/shared/game-template-runner";
import { CUSTOM_STEAM_GAME_ID } from "@alchemy/shared/games-custom";

import { assertAccountPaid } from "../billing/account-unpaid";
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
import type { AppDeps, SessionUser } from "../types";
import { assertConsent } from "./account-state";
import { assertCustomImagesOn, resolvedCustomImage } from "./custom-images";
import {
	assertRoomForServer,
	countOwnedServers,
	serverLimitFor,
} from "./server-limit";
import { assertCanSell } from "./server-rules";

/**
 * Stand-ins for the two startup values a Steam game must have. They only
 * pass the shared check of a create: a server with an image stores neither.
 */
const NO_STEAM_APP = {
	[STEAM_RUNNER_ENV.appId]: "1",
	[STEAM_RUNNER_ENV.launch]: "./unused",
};

export interface CustomImageCreateRequest {
	input: CreateCustomImageServerInput;
	/** The request's `Idempotency-Key` and body hash, when it had one. */
	intent: CreateIntent | null;
	user: Pick<SessionUser, "email" | "id" | "name">;
}

export interface CustomImageCreated {
	checkoutUrl: string | null;
	/** False: an earlier request with the same key made it. */
	created: boolean;
	server: GameServerDoc;
}

/** Bill a new paid server; it is removed again when that fails. */
async function startBilling(
	deps: AppDeps,
	server: GameServerDoc,
	user: CustomImageCreateRequest["user"]
): Promise<{ checkoutUrl: string | null; server: GameServerDoc }> {
	const { billing, store } = deps;
	try {
		if (await billing.joinUsageAccount(server)) {
			const joined = await store.findById(server._id.toString());
			return { checkoutUrl: null, server: joined ?? server };
		}
		const checkout = await billing.createCheckout(server, {
			email: user.email,
			id: user.id,
			name: user.name,
		});
		server.billing.checkoutId = checkout.id;
		await server.save();
		return { checkoutUrl: checkout.url, server };
	} catch (error) {
		await GameServer.deleteOne({ _id: server._id }).exec();
		throw error;
	}
}

/**
 * A new bring-your-own game that runs a container image. The same rules,
 * limits and billing as `POST /api/servers`; the image is looked up before
 * anything is written or paid for.
 */
export async function createCustomImageServer(
	deps: AppDeps,
	{ input, intent, user }: CustomImageCreateRequest
): Promise<CustomImageCreated> {
	const { billing, config, queue } = deps;
	assertCustomImagesOn(config);
	const earlier = await createdWithKey(user.id, intent);
	if (earlier) {
		return { checkoutUrl: null, created: false, server: earlier };
	}
	assertStartsAllowed(config);
	const { customImage: wanted, ...rest } = input;
	const createInput = {
		...rest,
		gameId: CUSTOM_STEAM_GAME_ID,
		trial: false,
		variables: NO_STEAM_APP,
	};
	const { game, plan } = resolveCreateInput(createInput, billing, config);
	// Outside the create lock: a slow registry must not use up its lease.
	const customImage = await resolvedCustomImage(deps, wanted);
	return await oneCreateAtATime(user.id, async () => {
		const replay = await createdWithKey(user.id, intent);
		if (replay) {
			return { checkoutUrl: null, created: false, server: replay };
		}
		const [, count, limit] = await Promise.all([
			assertConsent(user.id),
			countOwnedServers(user.id),
			serverLimitFor(user.id, config),
		]);
		assertRoomForServer(count, limit);
		await assertCanSell(deps, {
			location: input.location,
			plan,
			staticIp: input.staticIp === true,
		});
		const { fields, paid } = await newServerFields(
			deps,
			{ ...createInput, variables: {} },
			game,
			plan,
			user.id
		);
		if (paid) {
			await assertAccountPaid(billing.unpaid.invoices, user.id);
		}
		const server = await insertWithUniqueSlug({
			...fields,
			customImage,
			...intent,
		});
		deps.capacity.invalidate();
		const billed = paid
			? await startBilling(deps, server, user)
			: { checkoutUrl: null, server };
		await logCreated(server, game, plan, createInput, user.id);
		if (!paid) {
			await queue.enqueue(server._id.toString(), "deploy");
		}
		return { ...billed, created: true };
	});
}
