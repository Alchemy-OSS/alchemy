import type { ApiKeyScope } from "@alchemy/shared/api-keys";
import type { Permission } from "@alchemy/shared/permissions";
import { EnablePrioritySupportInputSchema } from "@alchemy/shared/priority-support";
import { Hono } from "hono";

import { assertOwnerPaid } from "../billing/account-unpaid";
import { forbidden } from "../lib/errors";
import { readJson } from "../lib/validate";
import { assertAccountScope } from "../services/access";
import { MongoAccountAddonStore } from "../services/account-addons";
import { PrioritySupportService } from "../services/priority-support";
import { requireUser } from "../services/session";
import type { AppDeps, AppEnv } from "../types";

/** `GET|PUT|DELETE /api/account/addons/priority-support`. */
export const PRIORITY_SUPPORT_ROUTE = "/api/account/addons/priority-support";

/**
 * What an API key needs to switch an account add-on: the existing
 * permission names (`settings` to manage, `billing` because it changes
 * what the account pays), on an owner key scoped to every server.
 */
const MANAGE_PERMISSIONS: readonly Permission[] = ["settings", "billing"];

/** Sessions pass; an API key needs account scope and both permissions. */
export function assertCanManageAccountAddon(
	scope: ApiKeyScope | null | undefined
): void {
	assertAccountScope(scope, "manage account add-ons");
	if (
		scope &&
		!MANAGE_PERMISSIONS.every((permission) =>
			scope.permissions.includes(permission)
		)
	) {
		throw forbidden(
			"This API key cannot manage account add-ons (it needs the settings and billing permissions)"
		);
	}
}

/** The service as the app wires it (MongoDB records, the port's defaults). */
export function defaultPrioritySupport(
	deps: Pick<AppDeps, "config">
): PrioritySupportService {
	return new PrioritySupportService({
		billingEnabled: deps.config.billingMode !== "disabled",
		billingMode: deps.config.billingMode,
		store: new MongoAccountAddonStore(),
	});
}

/**
 * Priority support for the signed-in account: read it, switch it on
 * (`{ payWith: "plan" | "credits" }`) and off.
 */
export function createPrioritySupportRoutes(
	deps: AppDeps,
	service: PrioritySupportService = defaultPrioritySupport(deps)
) {
	const app = new Hono<AppEnv>();
	app.use(PRIORITY_SUPPORT_ROUTE, requireUser(deps));
	app.get(PRIORITY_SUPPORT_ROUTE, async (c) =>
		c.json(await service.status(c.var.user.id))
	);
	app.put(PRIORITY_SUPPORT_ROUTE, async (c) => {
		assertCanManageAccountAddon(c.var.principal?.scope);
		const { payWith } = await readJson(c, EnablePrioritySupportInputSchema);
		const userId = c.var.user.id;
		// Already on: nothing new to pay.
		if (!(await service.status(userId)).on) {
			await assertOwnerPaid(deps.billing, userId);
		}
		return c.json(await service.enable(userId, payWith));
	});
	app.delete(PRIORITY_SUPPORT_ROUTE, async (c) => {
		assertCanManageAccountAddon(c.var.principal?.scope);
		return c.json(await service.disable(c.var.user.id));
	});
	return app;
}
