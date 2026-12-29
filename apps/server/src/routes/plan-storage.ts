import { isAdopted } from "@alchemy/db/adopted";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import { planStorageCentsPerGb } from "@alchemy/shared/addon-prices";
import {
	PlanStorageApplyInputSchema,
	PlanStorageInputSchema,
} from "@alchemy/shared/plan-storage";
import { Hono } from "hono";

import { assertNotPartnerSold } from "../billing/partner-checkout";
import { planStoragePayments } from "../billing/plan-storage-polar";
import { conflict } from "../lib/errors";
import { tryWithLease } from "../lib/server-action-lock";
import { readJson } from "../lib/validate";
import { serverFor } from "../services/access";
import { assertConsent } from "../services/account-state";
import { PlanStorageService } from "../services/plan-storage";
import {
	planStorageGrowable,
	planStorageOffered,
} from "../services/plan-storage-offer";
import { MongoPlanStorageStore } from "../services/plan-storage-store";
import { requireUser } from "../services/session";
import type { AppDeps, AppEnv } from "../types";

/** The service as the app wires it (MongoDB records, Polar payments). */
export function defaultPlanStorage(deps: AppDeps): PlanStorageService {
	return new PlanStorageService({
		centsPerGb: planStorageCentsPerGb(),
		growable: (server) =>
			planStorageGrowable(deps.config.provisionerDriver, server),
		offered: planStorageOffered(deps.config),
		payments: planStoragePayments(deps),
		platformMode: deps.config.billingMode,
		queue: deps.queue,
		serverStore: deps.store,
		store: new MongoPlanStorageStore(),
	});
}

/** A partner pays for a server it sold, and an adopted one is not ours. */
function assertCanTakeStorage(server: GameServerDoc): void {
	assertNotPartnerSold(
		server,
		"This server was sold to a customer, who pays for its plan, so it cannot take extra storage"
	);
	if (isAdopted(server)) {
		throw conflict(
			"This server runs on a machine outside the platform, so its disk cannot be made larger here",
			"plan_storage_unsupported"
		);
	}
}

/**
 * Extra storage of a server on a monthly plan, owner only (#82,
 * `@alchemy/shared/plan-storage`). Mounted by the plan add-on routes once
 * the `plan-storage` feature is released.
 */
export function createPlanStorageRoutes(
	deps: AppDeps,
	service = defaultPlanStorage(deps)
) {
	const app = new Hono<AppEnv>();
	app.use("*", requireUser(deps));

	app.get("/:id/plan-storage", async (c) => {
		const { server } = await serverFor(c, "owner");
		return c.json(await service.state(server));
	});

	app.post("/:id/plan-storage/quote", async (c) => {
		const { server } = await serverFor(c, "owner");
		assertCanTakeStorage(server);
		const input = await readJson(c, PlanStorageInputSchema);
		return c.json(await service.quote(server, input));
	});

	app.put("/:id/plan-storage", async (c) => {
		const { user } = c.var;
		const { server } = await serverFor(c, "owner");
		assertCanTakeStorage(server);
		await assertConsent(user.id);
		const input = await readJson(c, PlanStorageApplyInputSchema);
		// One change per server at a time, so a double submit never pays twice;
		// a repeat after it is quoted against the new amount.
		const applied = await tryWithLease(
			`plan-storage:${server._id.toString()}`,
			120_000,
			() =>
				service.apply(server, input, {
					email: user.email,
					id: user.id,
					name: user.name,
				}),
			() => {
				throw conflict("Another storage change is in progress", "busy");
			}
		);
		return c.json(applied);
	});

	return app;
}
