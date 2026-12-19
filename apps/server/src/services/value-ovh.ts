import type { GameServerFields } from "@alchemy/db/models/game-server.model";
import {
	OVH_VPS_DATACENTERS,
	OVH_VPS_SUBSIDIARY_API,
	OVH_VPS_VALUE_PLANS,
	type OvhVpsSubsidiary,
	parseOvhVpsStock,
} from "@alchemy/shared/ovh";

import { OVH_API_URLS } from "../config-ovh";
import { createLogger, errorMessage } from "../lib/logger";

/**
 * Issue #99: OVH VPS as a read-only Value stock source, off unless
 * `VALUE_OVH_ENABLED` turns it on (OVH bills outside the Azure credit).
 *
 * - Stock: only OVH's public, keyless answer is read,
 *   `GET /1.0/vps/order/rule/datacenter?ovhSubsidiary=…&planCode=…`, per
 *   subsidiary and VPS model; `linuxStatus: "available"` is in stock. A
 *   read is kept {@link OVH_STOCK_TTL_MS}; a failed one counts as out of
 *   stock.
 * - Orders: this API has no OVH order, cart or checkout client. The one
 *   way to an order is {@link orderOvhVps}, which refuses unless OVH is on
 *   and the customer's payment has cleared ({@link paymentCleared}); the
 *   ordering itself is the {@link OvhVpsOrders} it is given (a mock in the
 *   tests, nothing in production).
 */

const log = createLogger("value-ovh");

export const OVH_STOCK_TTL_MS = 5 * 60_000;
/** A stock read that takes longer counts as out of stock. */
const OVH_STOCK_TIMEOUT_MS = 5000;

const SUBSIDIARIES = [
	...new Set(
		Object.values(OVH_VPS_DATACENTERS).map(
			(datacenter) => datacenter.subsidiary
		)
	),
].sort();

/** The public stock URL of a VPS model in a subsidiary. */
export function ovhVpsStockUrl(
	subsidiary: OvhVpsSubsidiary,
	planCode: string
): string {
	const query = new URLSearchParams({ ovhSubsidiary: subsidiary, planCode });
	return `${OVH_API_URLS[OVH_VPS_SUBSIDIARY_API[subsidiary]]}/vps/order/rule/datacenter?${query}`;
}

export class OvhVpsStock {
	private readonly cache = new Map<
		string,
		{ at: number; inStock: Set<string> }
	>();
	private readonly fetchFn: typeof fetch;
	private readonly now: () => number;
	private readonly timeoutMs: number;

	constructor(options: {
		fetchFn: typeof fetch;
		now?: () => number;
		timeoutMs?: number;
	}) {
		this.fetchFn = options.fetchFn;
		this.now = options.now ?? Date.now;
		this.timeoutMs = options.timeoutMs ?? OVH_STOCK_TIMEOUT_MS;
	}

	private async readSubsidiary(
		subsidiary: OvhVpsSubsidiary,
		planCode: string
	): Promise<string[]> {
		try {
			const response = await this.fetchFn(
				ovhVpsStockUrl(subsidiary, planCode),
				{
					headers: { accept: "application/json" },
					signal: AbortSignal.timeout(this.timeoutMs),
				}
			);
			if (!response.ok) {
				throw new Error(`OVH answered ${response.status}`);
			}
			const listed = parseOvhVpsStock(await response.json());
			// Only the datacenters of this subsidiary count from its answer.
			return [...listed].filter(
				(name) => OVH_VPS_DATACENTERS[name]?.subsidiary === subsidiary
			);
		} catch (error) {
			log.warn("OVH VPS stock read failed; out of stock", {
				error: errorMessage(error),
				planCode,
				subsidiary,
			});
			return [];
		}
	}

	/** The datacenters that have a VPS model in stock (Linux). */
	async inStock(planCode: string): Promise<Set<string>> {
		const now = this.now();
		const cached = this.cache.get(planCode);
		if (cached && now - cached.at < OVH_STOCK_TTL_MS) {
			return cached.inStock;
		}
		const lists = await Promise.all(
			SUBSIDIARIES.map((subsidiary) =>
				this.readSubsidiary(subsidiary, planCode)
			)
		);
		const inStock = new Set(lists.flat());
		this.cache.set(planCode, { at: now, inStock });
		return inStock;
	}

	/** The datacenters that have the Value plan's VPS model in stock. */
	async inStockFor(planId: string): Promise<Set<string>> {
		const plan =
			OVH_VPS_VALUE_PLANS[planId as keyof typeof OVH_VPS_VALUE_PLANS];
		return plan ? await this.inStock(plan.planCode) : new Set();
	}
}

// ---------------------------------------------------------------------------
// Orders: only after a cleared payment
// ---------------------------------------------------------------------------

type PaidServer = Pick<GameServerFields, "billing" | "planId" | "status">;

/**
 * The customer's payment for the server has cleared: a subscription that
 * Polar confirmed (its id is stored by the paid webhook) and whose period
 * has not ended. A server still waiting for its checkout has not.
 */
export function paymentCleared(server: PaidServer, now: Date): boolean {
	const { billing } = server;
	return (
		server.status !== "pending_payment" &&
		billing?.mode === "subscription" &&
		Boolean(billing.subscriptionId) &&
		billing.currentPeriodEnd instanceof Date &&
		billing.currentPeriodEnd.getTime() > now.getTime()
	);
}

export interface OvhVpsOrderRequest {
	datacenter: string;
	extraDisk: string | null;
	planCode: string;
	serverId: string;
}

/** Whatever places an OVH VPS order (a mock in the tests; none in production). */
export interface OvhVpsOrders {
	order: (request: OvhVpsOrderRequest) => Promise<{ orderId: string }>;
}

export class OvhOrderRefused extends Error {
	readonly reason: "off" | "not_paid" | "no_plan" | "unknown_datacenter";

	constructor(reason: OvhOrderRefused["reason"], message: string) {
		super(message);
		this.name = "OvhOrderRefused";
		this.reason = reason;
	}
}

/**
 * Order the OVH VPS of a Value server, only when OVH is switched on and
 * the server's payment has cleared; otherwise {@link OvhOrderRefused} and
 * `orders` is never called.
 */
export async function orderOvhVps(
	deps: { enabled: boolean; orders: OvhVpsOrders },
	server: PaidServer & { _id: { toString: () => string } },
	datacenter: string,
	now: Date = new Date()
): Promise<{ orderId: string }> {
	if (!deps.enabled) {
		throw new OvhOrderRefused("off", "OVH is switched off (VALUE_OVH_ENABLED)");
	}
	if (!paymentCleared(server, now)) {
		throw new OvhOrderRefused(
			"not_paid",
			"An OVH server is ordered only after the customer's payment has cleared"
		);
	}
	const plan =
		OVH_VPS_VALUE_PLANS[server.planId as keyof typeof OVH_VPS_VALUE_PLANS];
	if (!plan) {
		throw new OvhOrderRefused(
			"no_plan",
			`Plan ${server.planId} has no OVH VPS`
		);
	}
	if (!OVH_VPS_DATACENTERS[datacenter]) {
		throw new OvhOrderRefused(
			"unknown_datacenter",
			`${datacenter} is not an OVH datacenter Value uses`
		);
	}
	return await deps.orders.order({
		datacenter,
		extraDisk: plan.extraDisk?.planCode ?? null,
		planCode: plan.planCode,
		serverId: server._id.toString(),
	});
}
