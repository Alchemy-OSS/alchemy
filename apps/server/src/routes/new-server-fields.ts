import { fillGeneratedSecrets, mergeVariables } from "@alchemy/db/variables";
import type { CreateServerInputSchema } from "@alchemy/shared/api";
import type { GameDefinition } from "@alchemy/shared/games";
import type { Plan } from "@alchemy/shared/plans";
import { TRIAL } from "@alchemy/shared/trial";
import type { z } from "zod";

import { serverBillingMode } from "../billing/server-billing-mode";
import { type ValueSaleDeps, valueServerFields } from "../services/value-sale";
import type { insertWithUniqueSlug } from "./server-create-guard";

export type NewServerFields = Parameters<typeof insertWithUniqueSlug>[0];

/**
 * Fields of a new server (v4 F10 trials run free and auto-hibernate fast;
 * v5 B2 the Static IP add-on is opt-in, on the server's own bill; v5 B7
 * the EULA was accepted with the create; issue #99 a Value server's tier
 * and capacity, refused with 409 `value_sold_out` when it is out of
 * stock, before any Polar call).
 */
export async function newServerFields(
	deps: ValueSaleDeps & { billing: { enabled: boolean } },
	input: z.infer<typeof CreateServerInputSchema>,
	game: GameDefinition,
	plan: Plan,
	userId: string
): Promise<{ fields: NewServerFields; paid: boolean }> {
	const { billing } = deps;
	const staticIp = !input.trial && input.staticIp === true;
	const paid = billing.enabled && !input.trial;
	const fields: NewServerFields = {
		autoHibernate: input.trial
			? { enabled: true, idleMinutes: TRIAL.idleMinutes }
			: undefined,
		// More games: a game without a wake protocol never has auto-wake
		// (its static IP still works).
		autoWake: { enabled: staticIp && game.wakeOnConnect },
		billing: {
			// Money review #13: the deploy's mode; "free" only on operator paths.
			mode: serverBillingMode(input, billing.mode),
		},
		desiredState: "running",
		...(game.eula
			? { eula: { acceptedAt: new Date(), acceptedBy: userId } }
			: {}),
		gameId: game.id,
		location: input.location,
		name: input.name,
		planId: plan.id,
		staticIp,
		status: paid ? "pending_payment" : "queued",
		statusMessage: paid ? "Waiting for payment" : "Queued for provisioning",
		userId,
		// v3 H1: RCON passwords are generated unless the user chose one.
		variables: fillGeneratedSecrets(
			game,
			mergeVariables(game.id, {}, input.variables)
		).variables,
		...(await valueServerFields(deps, { ...input, planId: plan.id })),
	};
	return { fields, paid };
}
