import { GameServer } from "@alchemy/db/models/game-server.model";
import type { ServerBillingMode } from "@alchemy/db/models/game-server-billing";
import {
	accountAddonMeter,
	serverAddonMeter,
} from "@alchemy/shared/addon-meters";
import { ADDON_UNAVAILABLE_PLAN_TYPE } from "@alchemy/shared/addons";
import type { BillingMode } from "@alchemy/shared/billing-mode";
import {
	type AccountAddonStore,
	MongoAccountAddonStore,
} from "../billing/account-addon-store";
import { ApiHttpError, conflict, notFound } from "../lib/errors";
import { isDuplicateKeyError } from "../lib/mongo-errors";
import { addonChangeBusy } from "./change-lock";
import type { AddonPayer } from "./quote";
import type { AddonServerRecord } from "./types";

/**
 * Paying for an add-on "with the plan": every such add-on is a line on the
 * server's own bill (account add-ons: on the account's), never an order or
 * checkout of its own (each costs Polar 50 cents plus 5%).
 *
 * - Usage billing: the add-on is metered per unit every minute and lands on
 *   the same Polar invoice as the server (server add-ons through the usage
 *   buckets, account add-ons through `billing/account-addon-meter.ts`).
 * - Subscription billing: Polar's subscription update can switch the
 *   product or the seat count, nothing else, so an add-on line cannot be
 *   added with confirmed fields yet. Refused with
 *   `addon_plan_type_unavailable` (the panel says "not available with this
 *   plan type yet"); never a free add-on.
 * - Billing disabled (self-hosted, nothing is billed anywhere): allowed,
 *   nothing to charge.
 */

/** How an add-on paid with the plan is charged. */
export type PlanCharge = "metered" | "none" | "refused";

/**
 * The rule. `serverMode` is the server's own billing mode (null for an
 * account add-on). Metered only when the platform meters usage AND the
 * server is usage-billed (a server left on a subscription, or free while
 * billing is on, cannot carry it).
 */
export function planCharge(
	platformMode: BillingMode,
	serverMode: ServerBillingMode | null
): PlanCharge {
	if (platformMode === "disabled") {
		return "none";
	}
	if (platformMode !== "usage") {
		return "refused";
	}
	return serverMode === null || serverMode === "usage" ? "metered" : "refused";
}

/** API error code of the refusal (the panel maps it to its sentence). */
export const PLAN_TYPE_UNAVAILABLE_CODE = "addon_plan_type_unavailable";

/** 409: this kind of billing cannot carry the add-on yet. */
export function addonPlanTypeUnavailable(): ApiHttpError {
	return new ApiHttpError(
		409,
		PLAN_TYPE_UNAVAILABLE_CODE,
		"This add-on is not available with this plan type yet",
		{ reason: ADDON_UNAVAILABLE_PLAN_TYPE }
	);
}

function billingStateUnavailable(): ApiHttpError {
	return new ApiHttpError(
		503,
		"addon_billing_unavailable",
		"This add-on cannot be billed with the plan yet"
	);
}

/**
 * Security M4: a metered add-on is sold only when the platform listed its
 * meter state as live in Polar (`POLAR_LIVE_ADDON_METERS`); otherwise its
 * events would land on no meter and the units would be free.
 */
function assertMeterLive(
	charge: PlanCharge,
	meterState: string,
	liveMeters: ReadonlySet<string>
): void {
	if (charge === "metered" && !liveMeters.has(meterState)) {
		throw billingStateUnavailable();
	}
}

/**
 * Server record field with the billable units of the add-ons without a
 * switch handler, one key per add-on id (`{ "database-mysql": 2 }`).
 * Absent: nothing billed. The usage meter reads it through
 * {@link resourceAddonUnits}.
 */
export const ADDON_UNITS_FIELD = "addonUnits";

/** Billable units of a resource add-on on a server record (0: none). */
export function resourceAddonUnits(
	server: AddonServerRecord,
	addonId: string
): number {
	const map = (server as Record<string, unknown>)[ADDON_UNITS_FIELD];
	let value: unknown;
	if (map instanceof Map) {
		// A hydrated document holds a Mongoose Map; a lean read a plain object.
		value = map.get(addonId);
	} else if (map && typeof map === "object") {
		value = (map as Record<string, unknown>)[addonId];
	}
	return typeof value === "number" && Number.isFinite(value) && value > 0
		? Math.floor(value)
		: 0;
}

/** Where "plan" payment records what the usage meters bill. */
export interface AddonBillingState {
	setUnits: (
		payer: AddonPayer,
		addonId: string,
		units: number
	) => Promise<void>;
}

/**
 * Server add-ons: writes the units on the server record, for the usage
 * meter. Refuses with `addon_billing_unavailable` while the server model
 * does not declare {@link ADDON_UNITS_FIELD} (Mongoose drops undeclared
 * paths) or the add-on has no usage meter, and with
 * `addon_plan_type_unavailable` when the server's billing cannot carry it.
 * Clearing units (a stop) is never refused.
 */
export class ServerRecordBillingState implements AddonBillingState {
	private readonly billingMode: BillingMode;
	private readonly liveMeters: ReadonlySet<string>;
	private readonly ready: () => boolean;
	private readonly serverMode: (
		serverId: string
	) => Promise<ServerBillingMode | null | undefined>;

	constructor(options: {
		billingMode: BillingMode;
		/** Meter states live in Polar (none by default: metered units are refused). */
		liveMeters?: readonly string[];
		ready?: () => boolean;
		/** The server's billing mode (undefined: no such server). */
		serverMode?: (
			serverId: string
		) => Promise<ServerBillingMode | null | undefined>;
	}) {
		this.billingMode = options.billingMode;
		this.liveMeters = new Set(options.liveMeters ?? []);
		this.ready =
			options.ready ??
			(() => Boolean(GameServer.schema.path(ADDON_UNITS_FIELD)));
		this.serverMode =
			options.serverMode ??
			(async (serverId) => {
				const server = await GameServer.findById(serverId)
					.select({ "billing.mode": 1 })
					.lean()
					.exec();
				return server ? (server.billing?.mode ?? null) : undefined;
			});
	}

	async setUnits(
		payer: AddonPayer,
		addonId: string,
		units: number
	): Promise<void> {
		const { serverId } = payer;
		const meter = serverAddonMeter(addonId);
		if (!(serverId && this.ready() && meter)) {
			throw billingStateUnavailable();
		}
		const path = `${ADDON_UNITS_FIELD}.${addonId}`;
		if (units <= 0) {
			await GameServer.updateOne(
				{ _id: serverId },
				{ $unset: { [path]: 1 } }
			).exec();
			return;
		}
		const mode = await this.serverMode(serverId);
		if (mode === undefined) {
			throw notFound("Server not found");
		}
		const charge = planCharge(this.billingMode, mode);
		if (charge === "refused") {
			throw addonPlanTypeUnavailable();
		}
		assertMeterLive(charge, meter.meterState, this.liveMeters);
		await GameServer.updateOne(
			{ _id: serverId },
			{ $set: { [path]: units } }
		).exec();
	}
}

/**
 * Account add-ons (priority support): under usage billing a row per
 * period with its units, metered by the account meter. The account needs
 * a usage-billed server, so the events have a Polar customer to land on
 * (409 `addon_needs_paid_server`). With billing disabled nothing is
 * recorded: there is nothing to bill, and a row kept from then would be
 * billed backwards if usage billing were switched on later.
 */
export class AccountBillingState implements AddonBillingState {
	private readonly billingMode: BillingMode;
	private readonly hasUsageServer: (accountId: string) => Promise<boolean>;
	private readonly liveMeters: ReadonlySet<string>;
	private readonly now: () => Date;
	private readonly store: AccountAddonStore;

	constructor(options: {
		billingMode: BillingMode;
		hasUsageServer?: (accountId: string) => Promise<boolean>;
		/** Meter states live in Polar (none by default: metered units are refused). */
		liveMeters?: readonly string[];
		now?: () => Date;
		store: AccountAddonStore;
	}) {
		this.billingMode = options.billingMode;
		this.liveMeters = new Set(options.liveMeters ?? []);
		this.store = options.store;
		this.now = options.now ?? (() => new Date());
		this.hasUsageServer =
			options.hasUsageServer ??
			(async (accountId) =>
				Boolean(
					await GameServer.exists({
						"billing.mode": "usage",
						deletedAt: null,
						// Paid (out of its first checkout) and not deleted.
						status: { $nin: ["deleted", "pending_payment"] },
						userId: accountId,
					})
				));
	}

	async setUnits(
		payer: AddonPayer,
		addonId: string,
		units: number
	): Promise<void> {
		const meter = accountAddonMeter(addonId);
		if (!meter) {
			throw billingStateUnavailable();
		}
		const at = this.now();
		if (units <= 0) {
			await this.store.end(payer.accountId, addonId, at);
			return;
		}
		const charge = planCharge(this.billingMode, null);
		if (charge === "refused") {
			throw addonPlanTypeUnavailable();
		}
		if (charge === "none") {
			return;
		}
		assertMeterLive(charge, meter.meterState, this.liveMeters);
		if (!(await this.hasUsageServer(payer.accountId))) {
			throw conflict(
				"Add a paid server to your account first: this add-on is billed with it",
				"addon_needs_paid_server"
			);
		}
		const current = await this.store.active(payer.accountId, addonId);
		if (current?.units === units) {
			return;
		}
		if (current) {
			await this.store.end(payer.accountId, addonId, at);
		}
		try {
			await this.store.open(payer.accountId, addonId, units, at);
		} catch (error) {
			// Another change opened the row first (unique active row): a clean
			// conflict instead of a 500 (verify-B money-addons 8).
			if (isDuplicateKeyError(error)) {
				throw addonChangeBusy();
			}
			throw error;
		}
	}
}

/**
 * The billing state of "plan" payment: server add-ons on the server
 * record, account add-ons (no server) as account rows.
 */
export class PlanBillingState implements AddonBillingState {
	private readonly account: AddonBillingState;
	private readonly server: AddonBillingState;

	constructor(parts: {
		account: AddonBillingState;
		server: AddonBillingState;
	}) {
		this.account = parts.account;
		this.server = parts.server;
	}

	setUnits(payer: AddonPayer, addonId: string, units: number): Promise<void> {
		return payer.serverId
			? this.server.setUnits(payer, addonId, units)
			: this.account.setUnits(payer, addonId, units);
	}
}

/**
 * The production billing state of "plan" payment for a platform billing
 * mode: server add-ons on the server record, account add-ons in
 * `account_addons` (the account meter bills them).
 */
export function planBillingState(
	billingMode: BillingMode,
	liveMeters: readonly string[]
): PlanBillingState {
	return new PlanBillingState({
		account: new AccountBillingState({
			billingMode,
			liveMeters,
			store: new MongoAccountAddonStore(),
		}),
		server: new ServerRecordBillingState({ billingMode, liveMeters }),
	});
}
