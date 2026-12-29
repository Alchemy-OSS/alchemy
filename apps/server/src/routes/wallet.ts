import type { ApiKeyScope } from "@alchemy/shared/api-keys";
import { WalletChargesQuerySchema } from "@alchemy/shared/credits";
import {
	AutoTopUpInputSchema,
	CreditCheckoutInputSchema,
} from "@alchemy/shared/credits-top-up";
import { Hono } from "hono";

import { createFlexRoutes } from "../flex/routes";
import { forbidden } from "../lib/errors";
import { readJson, readQuery } from "../lib/validate";
import { assertAccountScope } from "../services/access";
import { requireUser, sessionRequired } from "../services/session";
import type { AppDeps, AppEnv } from "../types";

/**
 * The wallet is the account's money: a session, or an owner API key scoped
 * to all servers (`assertAccountScope`) that also holds `billing`.
 */
export function assertWalletScope(scope: ApiKeyScope | null | undefined): void {
	assertAccountScope(scope, "read the credits wallet");
	if (scope && !scope.permissions.includes("billing")) {
		throw forbidden(
			"This API key cannot use the credits wallet (it needs the billing permission)"
		);
	}
}

/**
 * Credits wallet routes (`/api/wallet*`: balance, charges, credit packs and
 * auto top-up) and the Flex plan routes it pays for.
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

	app.get("/api/wallet/packs", requireUser(deps), (c) => {
		assertWalletScope(c.var.principal?.scope);
		return c.json(deps.credits.packs.list());
	});

	app.post("/api/wallet/checkout", requireUser(deps), async (c) => {
		assertWalletScope(c.var.principal?.scope);
		const { packId } = await readJson(c, CreditCheckoutInputSchema);
		return c.json(await deps.credits.packs.checkout(c.var.user, packId));
	});

	app.get("/api/wallet/auto-top-up", requireUser(deps), async (c) => {
		assertWalletScope(c.var.principal?.scope);
		return c.json(await deps.credits.autoTopUp.view(c.var.user.id));
	});

	// Charges a saved payment method later on: only a signed-in person agrees.
	app.put("/api/wallet/auto-top-up", requireUser(deps), async (c) => {
		if (c.var.principal?.scope) {
			throw sessionRequired();
		}
		const input = await readJson(c, AutoTopUpInputSchema);
		return c.json(await deps.credits.autoTopUp.save(c.var.user.id, input));
	});

	// #117: Flex plans are paid from the wallet: released with it.
	app.route("/", createFlexRoutes(deps));
	return app;
}
