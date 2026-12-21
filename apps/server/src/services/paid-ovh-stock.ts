import { paidOvhDatacentersFor, paidOvhVps } from "@alchemy/shared/paid-hosts";

import type { OvhVpsApi } from "../nodes/ovh-vps-api";
import type { PaidHostRequest, PaidHostStock } from "./paid-host-placement";

/** How long a stock read is kept, and a datacenter that failed an order skipped. */
export const OVH_PAID_STOCK_TTL_MS = 5 * 60_000;

/**
 * Issue #116: OVH VPS stock of the plans' models in the datacenters nearest
 * to where a server was sold, read from the account's
 * `GET /vps/order/rule/datacenter` (cached; a failed read is no stock).
 * Read only: it never orders anything.
 */
export class OvhVpsPaidStock implements PaidHostStock {
	readonly provider = "ovh-vps" as const;
	private readonly api: Pick<OvhVpsApi, "datacentersInStock">;
	private readonly cache = new Map<
		string,
		{ at: number; codes: Set<string> }
	>();
	private readonly datacenters: readonly string[] | null;
	private readonly now: () => number;
	private readonly soldOutUntil = new Map<string, number>();
	private readonly subsidiary: string;

	constructor(options: {
		api: Pick<OvhVpsApi, "datacentersInStock">;
		datacenters: readonly string[] | null;
		now?: () => number;
		subsidiary: string;
	}) {
		this.api = options.api;
		this.datacenters = options.datacenters;
		this.now = options.now ?? Date.now;
		this.subsidiary = options.subsidiary;
	}

	async locationFor(request: PaidHostRequest): Promise<string | null> {
		const vps = paidOvhVps(request.planId);
		const candidates = paidOvhDatacentersFor(
			request.location,
			this.datacenters
		);
		if (!vps || candidates.length === 0) {
			return null;
		}
		const { planCode } = vps.model;
		const inStock = await this.read(planCode);
		const now = this.now();
		return (
			candidates.find(
				(code) =>
					inStock.has(code) &&
					(this.soldOutUntil.get(`${planCode}@${code}`) ?? 0) <= now
			) ?? null
		);
	}

	markSoldOut(request: PaidHostRequest, location: string): void {
		const vps = paidOvhVps(request.planId);
		if (vps) {
			this.soldOutUntil.set(
				`${vps.model.planCode}@${location}`,
				this.now() + OVH_PAID_STOCK_TTL_MS
			);
		}
	}

	private async read(planCode: string): Promise<Set<string>> {
		const cached = this.cache.get(planCode);
		if (cached && this.now() - cached.at < OVH_PAID_STOCK_TTL_MS) {
			return cached.codes;
		}
		// A failed read throws: the placer logs it and counts it as no stock.
		const codes = await this.api.datacentersInStock(this.subsidiary, planCode);
		this.cache.set(planCode, { at: this.now(), codes });
		return codes;
	}
}
