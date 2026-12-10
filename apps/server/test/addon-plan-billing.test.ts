import { describe, expect, test } from "bun:test";
import type { ServerBillingMode } from "@alchemy/db/models/game-server-billing";
import { ADDON_UNAVAILABLE_PLAN_TYPE } from "@alchemy/shared/addons";
import type { BillingMode } from "@alchemy/shared/billing-mode";

import {
	AccountBillingState,
	type AddonBillingState,
	addonPlanTypeUnavailable,
	PlanBillingState,
	planCharge,
	resourceAddonUnits,
	ServerRecordBillingState,
} from "../src/addons/plan-billing";
import type { AddonPayer } from "../src/addons/quote";
import { ApiHttpError } from "../src/lib/errors";
import { MemoryAccountAddonStore } from "./helpers/memory-account-addon-store";

/**
 * "Pay with the plan": which kind of billing carries an add-on, and the
 * refusals of the server and account billing states (in memory; the
 * MongoDB writes of the server record are covered by the route tests).
 */

const SERVER_PAYER: AddonPayer = { accountId: "acct_1", serverId: "srv_1" };
const ACCOUNT_PAYER: AddonPayer = { accountId: "acct_1", serverId: null };
/** Words that would promise the add-on later instead of refusing it. */
const NOT_FINAL = /\byet\b|not available|coming|soon|later|unavailable/i;

async function refusalOf(
	run: () => Promise<unknown>
): Promise<{ code: string; details?: unknown; status: number }> {
	try {
		await run();
	} catch (error) {
		if (error instanceof ApiHttpError) {
			return { code: error.code, details: error.details, status: error.status };
		}
		throw error;
	}
	throw new Error("expected a refusal");
}

describe("which billing carries an add-on paid with the plan", () => {
	test("usage meters it, subscription refuses it, disabled charges nothing", () => {
		const cases: [BillingMode, ServerBillingMode | null, string][] = [
			["usage", "usage", "metered"],
			// Account add-ons (no server) under usage billing.
			["usage", null, "metered"],
			// A server left on a subscription, or free, under usage billing.
			["usage", "subscription", "refused"],
			["usage", "free", "refused"],
			["subscription", "subscription", "refused"],
			["subscription", null, "refused"],
			["disabled", "free", "none"],
			["disabled", null, "none"],
		];
		for (const [platform, server, expected] of cases) {
			expect(`${platform}/${server}: ${planCharge(platform, server)}`).toBe(
				`${platform}/${server}: ${expected}`
			);
		}
	});

	test("never free: only a platform without billing charges nothing, and a subscription server is never metered", () => {
		const platforms: BillingMode[] = ["usage", "subscription", "disabled"];
		const servers: (ServerBillingMode | null)[] = [
			"usage",
			"subscription",
			"free",
			null,
		];
		for (const platform of platforms) {
			for (const server of servers) {
				const charge = planCharge(platform, server);
				expect(`${platform}/${server}: ${charge === "none"}`).toBe(
					`${platform}/${server}: ${platform === "disabled"}`
				);
				if (server === "subscription") {
					expect(charge).not.toBe("metered");
				}
			}
		}
	});

	test("the refusal a customer can receive is plain and final", () => {
		const error = addonPlanTypeUnavailable();
		expect(error.status).toBe(409);
		expect(error.code).toBe("addon_plan_type_unavailable");
		expect(error.message).toBe(
			"This add-on can only be added to a server billed by the running hour"
		);
		expect(error.message).not.toMatch(NOT_FINAL);
	});
});

describe("server add-ons", () => {
	const state = (
		billingMode: BillingMode,
		serverMode: ServerBillingMode | null | undefined,
		ready = true,
		liveMeters: readonly string[] = ["database_mysql"]
	) =>
		new ServerRecordBillingState({
			billingMode,
			liveMeters,
			ready: () => ready,
			serverMode: () => Promise.resolve(serverMode),
		});

	test("a subscription-billed server refuses with the plan type reason", async () => {
		expect(
			await refusalOf(() =>
				state("usage", "subscription").setUnits(
					SERVER_PAYER,
					"database-mysql",
					2
				)
			)
		).toEqual({
			code: "addon_plan_type_unavailable",
			details: { reason: ADDON_UNAVAILABLE_PLAN_TYPE },
			status: 409,
		});
		expect(
			(
				await refusalOf(() =>
					state("subscription", "subscription").setUnits(
						SERVER_PAYER,
						"database-mysql",
						1
					)
				)
			).code
		).toBe("addon_plan_type_unavailable");
	});

	test("refuses units whose Polar meter is not live yet (Security M4)", async () => {
		const notLive = state("usage", "usage", true, ["website"]);
		expect(
			await refusalOf(() => notLive.setUnits(SERVER_PAYER, "database-mysql", 1))
		).toMatchObject({ code: "addon_billing_unavailable", status: 503 });
	});

	test("refuses what it cannot bill: model not ready, no meter, no server", async () => {
		expect(
			(
				await refusalOf(() =>
					state("usage", "usage", false).setUnits(
						SERVER_PAYER,
						"database-mysql",
						1
					)
				)
			).code
		).toBe("addon_billing_unavailable");
		// Static IP is billed by its own handler, priority support per account.
		for (const addonId of ["static-ip", "priority-support"]) {
			expect(
				(
					await refusalOf(() =>
						state("usage", "usage").setUnits(SERVER_PAYER, addonId, 1)
					)
				).code
			).toBe("addon_billing_unavailable");
		}
		expect(
			(
				await refusalOf(() =>
					state("usage", undefined).setUnits(SERVER_PAYER, "website", 1)
				)
			).status
		).toBe(404);
	});

	test("reads billable units from a plain or Mongoose map, ignoring anything that is not a count", () => {
		const plain = {
			addonUnits: { "database-mysql": 2, "database-redis": "3", website: -1 },
		} as never;
		expect(resourceAddonUnits(plain, "database-mysql")).toBe(2);
		expect(resourceAddonUnits(plain, "database-redis")).toBe(0);
		expect(resourceAddonUnits(plain, "website")).toBe(0);
		expect(resourceAddonUnits({}, "database-mysql")).toBe(0);
		const hydrated = {
			addonUnits: new Map([["database-postgres", 3]]),
		} as never;
		expect(resourceAddonUnits(hydrated, "database-postgres")).toBe(3);
	});
});

describe("account add-ons", () => {
	const at = new Date("2027-03-01T12:00:00Z");

	function accountState(
		billingMode: BillingMode,
		hasUsageServer = true,
		liveMeters: readonly string[] = ["priority_support"]
	): { state: AccountBillingState; store: MemoryAccountAddonStore } {
		const store = new MemoryAccountAddonStore();
		const state = new AccountBillingState({
			billingMode,
			hasUsageServer: () => Promise.resolve(hasUsageServer),
			liveMeters,
			now: () => at,
			store,
		});
		return { state, store };
	}

	test("usage billing opens a metered row, a new count replaces it, zero ends it", async () => {
		const { state, store } = accountState("usage");
		await state.setUnits(ACCOUNT_PAYER, "priority-support", 1);
		await state.setUnits(ACCOUNT_PAYER, "priority-support", 1);
		expect(store.rows).toHaveLength(1);
		expect(store.rows[0]).toMatchObject({
			meteredThrough: at,
			status: "active",
			units: 1,
		});
		await state.setUnits(ACCOUNT_PAYER, "priority-support", 2);
		expect(store.rows.map((row) => [row.status, row.units])).toEqual([
			["ended", 1],
			["active", 2],
		]);
		await state.setUnits(ACCOUNT_PAYER, "priority-support", 0);
		expect(store.rows.map((row) => row.status)).toEqual(["ended", "ended"]);
	});

	test("a change that loses the race answers 409 busy, not 500", async () => {
		const { state, store } = accountState("usage");
		store.open = () =>
			Promise.reject(Object.assign(new Error("E11000"), { code: 11_000 }));
		expect(
			await refusalOf(() =>
				state.setUnits(ACCOUNT_PAYER, "priority-support", 1)
			)
		).toMatchObject({ code: "busy", status: 409 });
	});

	test("opens no row while the account meter is not live in Polar (Security M4)", async () => {
		const { state, store } = accountState("usage", true, []);
		expect(
			(
				await refusalOf(() =>
					state.setUnits(ACCOUNT_PAYER, "priority-support", 1)
				)
			).code
		).toBe("addon_billing_unavailable");
		expect(store.rows).toEqual([]);
		const off = accountState("disabled", true, []);
		await off.state.setUnits(ACCOUNT_PAYER, "priority-support", 1);
		expect(off.store.rows).toEqual([]);
	});

	test("needs a paid server to bill on, and never sells under subscription billing", async () => {
		const without = accountState("usage", false);
		expect(
			(
				await refusalOf(() =>
					without.state.setUnits(ACCOUNT_PAYER, "priority-support", 1)
				)
			).code
		).toBe("addon_needs_paid_server");
		const subscription = accountState("subscription");
		expect(
			(
				await refusalOf(() =>
					subscription.state.setUnits(ACCOUNT_PAYER, "priority-support", 1)
				)
			).code
		).toBe("addon_plan_type_unavailable");
		expect([...without.store.rows, ...subscription.store.rows]).toEqual([]);
	});

	test("records nothing without billing, so nothing is billed backwards later", async () => {
		const { state, store } = accountState("disabled");
		await state.setUnits(ACCOUNT_PAYER, "priority-support", 1);
		expect(store.rows).toEqual([]);
	});

	test("refuses an add-on that has no account meter", async () => {
		const { state } = accountState("usage");
		expect(
			(
				await refusalOf(() =>
					state.setUnits(ACCOUNT_PAYER, "database-mysql", 1)
				)
			).code
		).toBe("addon_billing_unavailable");
	});
});

describe("plan billing state", () => {
	test("server add-ons go to the server record, account add-ons to the account", async () => {
		const calls: string[] = [];
		const recorder = (name: string): AddonBillingState => ({
			setUnits: (_payer, addonId, units) => {
				calls.push(`${name}:${addonId}:${units}`);
				return Promise.resolve();
			},
		});
		const state = new PlanBillingState({
			account: recorder("account"),
			server: recorder("server"),
		});
		await state.setUnits(SERVER_PAYER, "database-mysql", 2);
		await state.setUnits(ACCOUNT_PAYER, "priority-support", 1);
		expect(calls).toEqual([
			"server:database-mysql:2",
			"account:priority-support:1",
		]);
	});
});
