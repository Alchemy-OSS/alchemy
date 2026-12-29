import {
	GameServer,
	type GameServerDoc,
	type GameServerFields,
} from "@alchemy/db/models/game-server.model";
import {
	fillGeneratedSecrets,
	mergeVariables,
	validateNewVariables,
} from "@alchemy/db/variables";
import {
	type CreateExtraServerInput,
	CreateExtraServerInputSchema,
} from "@alchemy/shared/plan-addons";
import { PLANS, planSupportsGame } from "@alchemy/shared/plans";
import type { z } from "zod";

import { badRequest, conflict } from "../lib/errors";
import { gameForNewServer } from "../lib/game-rules";
import { waitWithLease } from "../lib/server-action-lock";
import { generateSlug } from "../lib/slug";
import type { JobQueue } from "../provisioner/queue";
import { newServerEventFields } from "./account-events";
import { logActivity } from "./activity";
import type { PlanAddonsStore } from "./plan-addons-store";
import { eulaRequired } from "./server-rules";

const MAX_SLUG_ATTEMPTS = 5;

export type ExtraServerInput = z.output<typeof CreateExtraServerInputSchema>;

export interface ExtraServersDeps {
	/** Refuses when the region has no room for the server (`assertCanSell`). */
	assertRoom?: (main: GameServerDoc) => Promise<void>;
	queue: Pick<JobQueue, "enqueue">;
	store: PlanAddonsStore;
}

/**
 * Create one of the extra servers a server has paid for: a copy of its
 * plan in its location, billed under the main server (`billing.mode`
 * "free": the extra-servers subscription pays for it), with a game the
 * owner picks. Refused beyond the paid count.
 */
export async function createExtraServer(
	deps: ExtraServersDeps,
	main: GameServerDoc,
	rawInput: CreateExtraServerInput,
	userId: string
): Promise<GameServerDoc> {
	const input = CreateExtraServerInputSchema.parse(rawInput);
	const mainId = main._id.toString();
	if (main.extraServerOf || main.trial?.active) {
		throw conflict(
			"Extra servers are created from a paid main server",
			"plan_addon_extra_server"
		);
	}
	const plan = PLANS[main.planId];
	const game = gameForNewServer(input.gameId);
	if (!(plan && game)) {
		throw badRequest("Unknown game or plan");
	}
	if (!planSupportsGame(plan, game)) {
		throw badRequest(
			`The ${plan.name} plan does not have enough resources for ${game.name}`
		);
	}
	if (game.eula && input.acceptEula !== true) {
		throw eulaRequired(game, 400);
	}
	const issues = validateNewVariables(game, input.variables);
	if (issues.length > 0) {
		throw badRequest("Invalid variables", issues);
	}
	// #64: the slot count and the insert run once per main server at a
	// time, so parallel requests cannot fill more slots than were paid for.
	return await waitWithLease(`extra-servers:${mainId}`, 30_000, () =>
		createInSlot(deps, { game, input, main, plan, userId })
	);
}

async function createInSlot(
	deps: ExtraServersDeps,
	{
		game,
		input,
		main,
		plan,
		userId,
	}: {
		game: NonNullable<ReturnType<typeof gameForNewServer>>;
		input: ReturnType<typeof CreateExtraServerInputSchema.parse>;
		main: GameServerDoc;
		plan: NonNullable<(typeof PLANS)[keyof typeof PLANS]>;
		userId: string;
	}
): Promise<GameServerDoc> {
	const mainId = main._id.toString();
	const [paid, existing] = await Promise.all([
		deps.store.get(mainId),
		deps.store.extraServers(mainId),
	]);
	if (existing.length >= paid.extraServers) {
		throw conflict(
			paid.extraServers === 0
				? "Buy an extra server first"
				: "All the extra servers you paid for are in use",
			"plan_addon_no_slot"
		);
	}
	// The region must still have room for one more server of the plan.
	await deps.assertRoom?.(main);
	const server = await insert({
		autoWake: { enabled: false },
		billing: { mode: "free" },
		desiredState: "running",
		extraServerOf: mainId,
		...(game.eula
			? { eula: { acceptedAt: new Date(), acceptedBy: userId } }
			: {}),
		gameId: game.id,
		location: main.location,
		name: input.name,
		planId: plan.id,
		staticIp: false,
		status: "queued",
		statusMessage: "Queued for provisioning",
		userId: main.userId.toString(),
		variables: fillGeneratedSecrets(
			game,
			mergeVariables(game.id, {}, input.variables)
		).variables,
	});
	const serverId = server._id.toString();
	await logActivity({
		message: `Extra server "${server.name}" created (${game.shortName}, ${plan.name}) for ${main.name}`,
		metadata: { extraServerOf: mainId },
		serverId,
		type: "server.created",
		userId,
	});
	await deps.queue.enqueue(serverId, "deploy");
	return server;
}

async function insert(
	fields: Omit<
		Partial<GameServerFields>,
		"autoHibernate" | "autoWake" | "billing" | "slug" | "variables"
	> & {
		autoWake: { enabled: boolean };
		billing: { mode: GameServerFields["billing"]["mode"] };
		gameId: GameServerFields["gameId"];
		variables: Record<string, string>;
	}
): Promise<GameServerDoc> {
	for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt += 1) {
		try {
			return await GameServer.create({
				...fields,
				...(fields.userId ? newServerEventFields(fields.userId) : {}),
				slug: generateSlug(fields.gameId),
			});
		} catch (error) {
			if ((error as { code?: number }).code !== 11_000) {
				throw error;
			}
		}
	}
	throw conflict("Could not allocate a unique server address, please retry");
}
