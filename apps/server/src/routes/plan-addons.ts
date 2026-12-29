import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import {
	CreateExtraServerInputSchema,
	PlanAddonsApplyInputSchema,
	PlanAddonsInputSchema,
} from "@alchemy/shared/plan-addons";
import { getPlan } from "@alchemy/shared/plans";
import { gateOpen } from "@alchemy/shared/release";
import { Hono } from "hono";

import { assertOwnerPaid } from "../billing/account-unpaid";
import { assertNotPartnerSold } from "../billing/partner-checkout";
import { PolarPlanAddonPayments } from "../billing/plan-addon-polar";

import { conflict, notFound } from "../lib/errors";
import { tryWithLease } from "../lib/server-action-lock";
import { assertStartsAllowed } from "../lib/starts-paused";
import { readJson } from "../lib/validate";
import { serverFor } from "../services/access";
import { assertConsent } from "../services/account-state";
import { createExtraServer } from "../services/extra-servers";
import { PlanAddonsService } from "../services/plan-addons";
import { planAddonOffered } from "../services/plan-addons-offer";
import {
	MongoPlanAddonsStore,
	type PlanAddonsStore,
} from "../services/plan-addons-store";
import { requestServerDeletion } from "../services/server-delete";
import { assertCanSell } from "../services/server-rules";
import { requireUser } from "../services/session";
import type { AppDeps, AppEnv } from "../types";
import { createPlanStorageRoutes } from "./plan-storage";

/**
 * Room for one more server of the server's plan in its region: the same
 * check as creating a server (sellable, not paused, region open, Hetzner
 * stock, account limits), before anything is charged.
 */
export function assertRoomFor(
	deps: Pick<AppDeps, "availability" | "capacity" | "paidHosts">
): (server: GameServerDoc) => Promise<void> {
	return async (server) => {
		const plan = getPlan(server.planId);
		if (!plan) {
			throw notFound("Plan not found");
		}
		await assertCanSell(deps, {
			extraServer: true,
			location: server.location,
			plan,
			staticIp: false,
		});
	};
}

/**
 * Plan add-ons of a server, owner only (`@alchemy/shared/plan-addons`):
 * the state, the quote of a change, the change itself (extra memory and
 * extra servers, pro rata) and the creation of a paid extra server.
 * Mounted only once the `plan-addons` feature is released.
 */
/** The service as the app wires it (MongoDB records, Polar payments). */
export function defaultPlanAddons(deps: AppDeps): {
	records: PlanAddonsStore;
	service: PlanAddonsService;
} {
	const records = new MongoPlanAddonsStore();
	const { polar } = deps.billing;
	const service = new PlanAddonsService({
		assertRoom: assertRoomFor(deps),
		deleteExtraServer: async (serverId, userId) => {
			const doc = await deps.store.findById(serverId);
			if (!doc) {
				throw notFound("Server not found");
			}
			await requestServerDeletion(deps, doc, userId, "Extra server removed");
		},
		offered: (addonId, server) =>
			planAddonOffered(deps.config, addonId, server),
		payments: polar
			? new PolarPlanAddonPayments({
					invoices: deps.billing.unpaid.invoices,
					polar,
					products: deps.config.polarProducts,
					successUrl: deps.config.polarSuccessUrl,
				})
			: null,
		platformMode: deps.config.billingMode,
		queue: deps.queue,
		serverStore: deps.store,
		startsPaused: deps.config,
		store: records,
	});
	return { records, service };
}

const NO_PARTNER_ADDONS =
	"This server was sold to a customer, who pays for its plan, so it cannot take add-ons";

export function createPlanAddonsRoutes(
	deps: AppDeps,
	{ records, service } = defaultPlanAddons(deps)
) {
	const app = new Hono<AppEnv>();
	app.use("*", requireUser(deps));

	// Extra storage (#82): its own feature, off sale until it has a price.
	if (gateOpen("plan-storage", deps.released)) {
		app.route("/", createPlanStorageRoutes(deps));
	}

	app.get("/:id/plan-addons", async (c) => {
		const { server } = await serverFor(c, "owner");
		return c.json(await service.state(server));
	});

	app.post("/:id/plan-addons/quote", async (c) => {
		const { server } = await serverFor(c, "owner");
		const input = await readJson(c, PlanAddonsInputSchema);
		return c.json(await service.quote(server, input));
	});

	app.put("/:id/plan-addons", async (c) => {
		const { user } = c.var;
		const { server } = await serverFor(c, "owner");
		assertNotPartnerSold(server, NO_PARTNER_ADDONS);
		await assertConsent(user.id);
		const input = await readJson(c, PlanAddonsApplyInputSchema);
		// #64: one change per server at a time, so a double submit never pays
		// or refunds twice; a repeat after it is quoted against the new counts.
		const applied = await tryWithLease(
			`plan-addons:${server._id.toString()}`,
			120_000,
			() =>
				service.apply(server, input, {
					email: user.email,
					id: user.id,
					name: user.name,
				}),
			() => {
				throw conflict("Another add-on change is in progress", "busy");
			}
		);
		return c.json(applied);
	});

	app.post("/:id/plan-addons/servers", async (c) => {
		const { user } = c.var;
		// Starts paused: refused before a server that cannot start is created.
		assertStartsAllowed(deps.config);
		const { server } = await serverFor(c, "owner");
		assertNotPartnerSold(server, NO_PARTNER_ADDONS);
		await assertConsent(user.id);
		// Security review: no new server while the account owes an invoice.
		await assertOwnerPaid(deps.billing, user.id);
		const input = await readJson(c, CreateExtraServerInputSchema);
		const created = await createExtraServer(
			{ assertRoom: assertRoomFor(deps), queue: deps.queue, store: records },
			server,
			input,
			user.id
		);
		deps.capacity.invalidate();
		return c.json(
			{ checkoutUrl: null, server: deps.store.toDto(created) },
			201
		);
	});

	return app;
}
