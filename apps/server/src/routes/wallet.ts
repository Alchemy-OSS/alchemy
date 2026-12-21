import type { ApiKeyScope } from "@alchemy/shared/api-keys";
import { WalletChargesQuerySchema } from "@alchemy/shared/credits";
import { Hono } from "hono";

import { createFlexRoutes } from "../flex/routes";
import { forbidden } from "../lib/errors";
import { readQuery } from "../lib/validate";
import { assertAccountScope } from "../services/access";
import { requireUser } from "../services/session";
import type { AppDeps, AppEnv } from "../types";

/**
 * The wallet is the account's money: a session, or an owner API key scoped
 * to all servers (`assertAccountScope`) that also holds `billing`.
 */
export function assertWalletScope(scope: ApiKeyScope | null | undefined): void {
	assertAccountScope(scope, "read the credits wallet");
	if (scope && !scope.permissions.includes("billing")) {
		throw forbidden(
			"This API key cannot read the credits wallet (it needs the billing permission)"
		);
	}
}

/**
 * Credits wallet read routes (`GET /api/wallet`, `GET /api/wallet/charges`)
 * and the Flex plan routes it pays for.
 */
export function createWalletRoutes(deps: AppDeps) {
	const app = new Hono<AppEnv>();

	app.get("/api/wallet", requireUser(deps), async (c) => {
		assertWalletScope(c.var.principal?.scope);
		return c.json(await deps.credits.wallet.view(c.var.user.id));
	});

	app.get("/api/wallet/charges", requireUser(deps), async (c) => {
		assertWalletScope(c.var.principal?.scope);
		const { limit } = readQuery(c, WalletChargesQuerySchema);
		return c.json(
			await deps.credits.wallet.recentCharges(c.var.user.id, limit)
		);
	});

	// #117: Flex plans are paid from the wallet: released with it.
	app.route("/", createFlexRoutes(deps));
	return app;
}
