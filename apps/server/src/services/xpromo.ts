import { XpromoClick } from "@alchemy/db/models/xpromo-click.model";
import { TENTPOLES, type Tentpole } from "@alchemy/shared/tentpoles";
import {
	type AlchemyXpromoSurface,
	parseRenownTentpoles,
	RENOWN_TENTPOLES_PATH,
	resolveXpromo,
	XPROMO_CACHE_MS,
	XPROMO_FETCH_TIMEOUT_MS,
	type XpromoClickInput,
	type XpromoClickTotalsResponse,
	type XpromoResponse,
} from "@alchemy/shared/xpromo";

import { createLogger, errorMessage } from "../lib/logger";

const log = createLogger("xpromo");

const DAY_MS = 24 * 60 * 60_000;
const TRAILING_SLASHES = /\/+$/;

export type TentpoleSource = XpromoResponse["source"];

export interface TentpoleList {
	source: TentpoleSource;
	tentpoles: readonly Tentpole[];
}

export interface XpromoServiceOptions {
	/** How long a list (fetched or fallback) is reused; default 10 min. */
	cacheMs?: number;
	/**
	 * XPROMO_ENABLED (#62): false answers "nothing to show" on every
	 * surface and never calls Renown. Off by default in config.
	 */
	enabled: boolean;
	fetch?: typeof fetch;
	now?: () => number;
	/**
	 * Base URL of the Renown API (RENOWN_API_URL); null: no request is
	 * made and the bundled calendar is served.
	 */
	renownApiUrl: string | null;
	/** Per-request timeout; default 3 s. */
	timeoutMs?: number;
	/** The abort signal of one request; default `AbortSignal.timeout`. */
	timeoutSignal?: (ms: number) => AbortSignal;
}

const BUNDLED: TentpoleList = { source: "bundled", tentpoles: TENTPOLES };

/**
 * Renown's tentpole calendar for the cross-promo surfaces: fetched from
 * the Renown API with a timeout, cached in memory per instance, and the
 * bundled `TENTPOLES` without RENOWN_API_URL or on any failure
 * (unreachable, timeout, non-2xx, bad JSON or a body that does not parse).
 * A failure is cached too, so a down Renown costs one slow request per
 * cache window, not one per page view.
 */
export class XpromoService {
	private readonly cacheMs: number;
	private readonly enabled: boolean;
	private readonly fetchImpl: typeof fetch;
	private readonly now: () => number;
	private readonly timeoutMs: number;
	private readonly timeoutSignal: (ms: number) => AbortSignal;
	private readonly url: string | null;
	private cached: { at: number; list: TentpoleList } | null = null;
	private inflight: Promise<TentpoleList> | null = null;

	constructor(options: XpromoServiceOptions) {
		this.cacheMs = options.cacheMs ?? XPROMO_CACHE_MS;
		this.enabled = options.enabled;
		this.fetchImpl = options.fetch ?? fetch;
		this.now = options.now ?? Date.now;
		this.timeoutMs = options.timeoutMs ?? XPROMO_FETCH_TIMEOUT_MS;
		this.timeoutSignal =
			options.timeoutSignal ?? ((ms) => AbortSignal.timeout(ms));
		this.url = options.renownApiUrl
			? `${options.renownApiUrl.replace(TRAILING_SLASHES, "")}${RENOWN_TENTPOLES_PATH}`
			: null;
	}

	/** The current calendar (cached; concurrent misses share one request). */
	async tentpoles(): Promise<TentpoleList> {
		const { cached } = this;
		if (cached && this.now() - cached.at < this.cacheMs) {
			return cached.list;
		}
		if (!this.inflight) {
			this.inflight = this.load().finally(() => {
				this.inflight = null;
			});
		}
		return await this.inflight;
	}

	/** The promo one Alchemy surface shows now (null promo: show nothing). */
	async promo(
		surface: AlchemyXpromoSurface,
		now: Date = new Date(this.now())
	): Promise<XpromoResponse> {
		if (!this.enabled) {
			return { promo: null, source: "bundled" };
		}
		const { source, tentpoles } = await this.tentpoles();
		return { promo: resolveXpromo(surface, tentpoles, now), source };
	}

	private async load(): Promise<TentpoleList> {
		const fetched = this.url ? await this.fetchRenown(this.url) : null;
		const list: TentpoleList = fetched
			? { source: "renown", tentpoles: fetched }
			: BUNDLED;
		this.cached = { at: this.now(), list };
		return list;
	}

	private async fetchRenown(url: string): Promise<Tentpole[] | null> {
		try {
			const response = await this.fetchImpl(url, {
				headers: { Accept: "application/json" },
				signal: this.timeoutSignal(this.timeoutMs),
			});
			if (!response.ok) {
				await response.body?.cancel().catch(() => undefined);
				log.warn("renown tentpoles unavailable, using the bundled list", {
					status: response.status,
				});
				return null;
			}
			const tentpoles = parseRenownTentpoles(await response.json());
			if (!tentpoles) {
				log.warn("renown tentpoles did not parse, using the bundled list");
			}
			return tentpoles;
		} catch (error) {
			log.warn("renown tentpoles request failed, using the bundled list", {
				error: errorMessage(error),
			});
			return null;
		}
	}
}

/** `YYYY-MM-DD` (UTC). */
export function utcDay(date: Date): string {
	return date.toISOString().slice(0, 10);
}

/**
 * Count one click: `$inc` on the (UTC day, surface, campaign) counter,
 * created on first use. The input is already validated
 * (`XpromoClickInputSchema`); nothing about the visitor is written.
 */
export async function recordXpromoClick(
	input: XpromoClickInput,
	now: Date = new Date()
): Promise<void> {
	await XpromoClick.updateOne(
		{ campaign: input.campaign, day: utcDay(now), surface: input.surface },
		{ $inc: { count: 1 }, $set: { updatedAt: now } },
		{ upsert: true }
	).exec();
}

/** Click counters of the last `days` UTC days (today included), for operators. */
export async function xpromoClickTotals(
	days: number,
	now: Date = new Date()
): Promise<XpromoClickTotalsResponse> {
	const since = utcDay(new Date(now.getTime() - (days - 1) * DAY_MS));
	const rows = await XpromoClick.find({ day: { $gte: since } })
		// Newest day first, then surface and campaign (string form keeps the order).
		.sort("-day surface campaign")
		.lean()
		.exec();
	const sums = new Map<
		string,
		{ campaign: string; count: number; surface: string }
	>();
	for (const row of rows) {
		const key = `${row.surface}|${row.campaign}`;
		const entry = sums.get(key) ?? {
			campaign: row.campaign,
			count: 0,
			surface: row.surface,
		};
		entry.count += row.count;
		sums.set(key, entry);
	}
	return {
		days: rows.map((row) => ({
			campaign: row.campaign,
			count: row.count,
			day: row.day,
			surface: row.surface,
		})),
		since,
		totals: [...sums.values()].sort(
			(a, b) =>
				b.count - a.count ||
				a.surface.localeCompare(b.surface) ||
				a.campaign.localeCompare(b.campaign)
		),
	};
}
