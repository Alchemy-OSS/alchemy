import type { GameServerHost } from "@alchemy/db/models/game-server-host";
import { serverTypeInStock } from "@alchemy/infra/server-types";
import {
	AVAILABILITY_CACHE_MS,
	type HetznerServerTypesResponse,
	HetznerServerTypesResponseSchema,
} from "@alchemy/shared/availability";
import type { LocationId } from "@alchemy/shared/locations";
import {
	type PaidHostProvider,
	paidHetznerLocationsFor,
	paidHetznerServerType,
} from "@alchemy/shared/paid-hosts";

import type { HetznerReader } from "../lib/hetzner-api";
import { createLogger, errorMessage } from "../lib/logger";

const log = createLogger("paid-host-placement");

/** What a paid server is placed for: its plan and where it was sold. */
export interface PaidHostRequest {
	location: LocationId;
	planId: string;
}

/**
 * One provider paid servers can run on (issue #115): where it has the plan
 * in stock right now. Hetzner Cloud first, then OVH VPS (#116 plugs its
 * stock in here with `provider: "ovh-vps"`).
 */
export interface PaidHostStock {
	/** The provider's location with the plan in stock; null: none right now. */
	locationFor: (request: PaidHostRequest) => Promise<string | null>;
	/** A create in `location` failed for capacity: count it sold out for a while. */
	markSoldOut?: (request: PaidHostRequest, location: string) => void;
	readonly provider: PaidHostProvider;
}

/** What {@link placeableOnPaidHost} reads of a server. */
export type PlaceableServer = PaidHostRequest & {
	adopted?: unknown;
	billing?: { mode?: string | null } | null;
	capacityTier?: string | null;
	complimentary?: unknown;
	trial?: unknown;
};

/**
 * Only a server paid by its own monthly subscription (always-on) goes to a
 * paid host: never a trial, a complimentary, an adopted or a Value server,
 * nor one billed by usage (Flex, #117).
 */
export function placeableOnPaidHost(server: PlaceableServer): boolean {
	return (
		server.billing?.mode === "subscription" &&
		!server.trial &&
		!server.complimentary &&
		!server.adopted &&
		server.capacityTier !== "value"
	);
}

/**
 * Picks the host of a paid server when its payment clears, and again at
 * its first deploy (stock may have moved in between): the first provider
 * with the plan in stock. Null: none of them, the server runs on the
 * platform's own cloud as before, so a sale is never a dead end.
 */
export class PaidHostPlacer {
	private readonly stocks: readonly PaidHostStock[];
	private readonly now: () => Date;

	constructor(
		stocks: readonly PaidHostStock[],
		now: () => Date = () => new Date()
	) {
		this.stocks = stocks;
		this.now = now;
	}

	async place(request: PaidHostRequest): Promise<GameServerHost | null> {
		for (const stock of this.stocks) {
			const location = await stock.locationFor(request).catch((error) => {
				log.warn("paid host stock read failed", {
					error: errorMessage(error),
					provider: stock.provider,
				});
				return null;
			});
			if (location) {
				return { location, placedAt: this.now(), provider: stock.provider };
			}
		}
		return null;
	}

	/**
	 * The host of a server whose payment just cleared: null when it is not
	 * {@link placeableOnPaidHost} or nothing has its plan in stock. Never
	 * throws (the payment webhook must not fail over a stock read).
	 */
	async placePaid(server: PlaceableServer): Promise<GameServerHost | null> {
		if (!placeableOnPaidHost(server)) {
			return null;
		}
		return await this.place(server).catch(() => null);
	}

	/** A create on `host` failed for capacity: its provider skips that location for a while. */
	soldOut(
		request: PaidHostRequest,
		host: Pick<GameServerHost, "location" | "provider">
	): void {
		const stock = this.stocks.find((entry) => entry.provider === host.provider);
		stock?.markSoldOut?.(request, host.location);
	}
}

interface Snapshot {
	at: number;
	response: HetznerServerTypesResponse;
}

/**
 * Hetzner Cloud stock of the plans' CX types in the allowed EU locations,
 * read from `GET /v1/server_types` (cached for `AVAILABILITY_CACHE_MS`; the
 * last good read when Hetzner does not answer; nothing in stock before the
 * first good read). Read only: it never creates anything.
 */
export class HetznerCloudStock implements PaidHostStock {
	readonly provider = "hetzner-cloud" as const;
	private readonly locations: readonly string[];
	private readonly now: () => number;
	private readonly reader: HetznerReader;
	private readonly soldOutUntil = new Map<string, number>();
	private snapshot: Snapshot | null = null;

	constructor(options: {
		locations: readonly string[];
		now?: () => number;
		reader: HetznerReader;
	}) {
		this.locations = options.locations;
		this.now = options.now ?? Date.now;
		this.reader = options.reader;
	}

	async locationFor(request: PaidHostRequest): Promise<string | null> {
		const type = paidHetznerServerType(request.planId);
		const candidates = paidHetznerLocationsFor(
			request.location,
			this.locations
		);
		if (!type || candidates.length === 0) {
			return null;
		}
		const snapshot = await this.read();
		if (!snapshot) {
			return null;
		}
		const now = this.now();
		return (
			candidates.find(
				(location) =>
					(this.soldOutUntil.get(`${type}@${location}`) ?? 0) <= now &&
					serverTypeInStock(snapshot.response, type, location, new Date(now))
			) ?? null
		);
	}

	markSoldOut(request: PaidHostRequest, location: string): void {
		const type = paidHetznerServerType(request.planId);
		if (type) {
			this.soldOutUntil.set(
				`${type}@${location}`,
				this.now() + AVAILABILITY_CACHE_MS
			);
		}
	}

	private async read(): Promise<Snapshot | null> {
		const cached = this.snapshot;
		if (cached && this.now() - cached.at < AVAILABILITY_CACHE_MS) {
			return cached;
		}
		try {
			const types = await this.reader.list("/server_types", "server_types");
			this.snapshot = {
				at: this.now(),
				response: HetznerServerTypesResponseSchema.parse({
					server_types: types,
				}),
			};
		} catch (error) {
			log.warn("Hetzner Cloud stock read failed", {
				error: errorMessage(error),
			});
		}
		return this.snapshot;
	}
}
