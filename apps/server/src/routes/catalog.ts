import type { AddonCatalogEntryDto } from "@alchemy/shared/addon-catalog";
import type { CatalogAddonDto } from "@alchemy/shared/addons";
import {
	type CatalogFeatures,
	CLIENT_CAPABILITIES_HEADER,
	type ClientCapability,
} from "@alchemy/shared/api";
import { API_KEY_HEADER } from "@alchemy/shared/api-keys";
import type { BillingMode } from "@alchemy/shared/billing-mode";
import { locationVisibleToClient } from "@alchemy/shared/client-dto";
import { OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";
import type { GameDefinition } from "@alchemy/shared/games";
import { LEGAL_VERSION } from "@alchemy/shared/legal";
import type { LocationInfo } from "@alchemy/shared/locations";
import {
	currentOpenLocations,
	openLocationList,
	openLocationsOf,
} from "@alchemy/shared/open-locations";
import {
	type LocationId,
	PLAN_LIST,
	type Plan,
	planSupportsGame,
	v5PlanId,
} from "@alchemy/shared/plans";
import { currentPriceBook, type PriceBook } from "@alchemy/shared/price-book";
import {
	currentSalePauses,
	type SalePauses,
} from "@alchemy/shared/sale-pauses";
import { MinecraftVersionsQuerySchema } from "@alchemy/shared/versions";
import {
	type LocationPriceZones,
	locationPriceZones,
	type PlanPricesByZone,
	planPricesByZone,
} from "@alchemy/shared/zone-prices";
import { Effect } from "effect";
import { Hono } from "hono";
import { addonCatalogAnswer, catalogAddons } from "../addons";
import { staticIpAddonOffered } from "../addons/static-ip";

import type { AppConfig } from "../config";
import { aiApiKey } from "../config-ai";
import { attempt } from "../effect/errors";
import { effectRoutes, HonoContext, queryParams } from "../effect/hono";
import {
	currentClientCapabilities,
	plansForClient,
} from "../lib/client-capabilities";
import { gamesForClient } from "../lib/game-rules";
import { createLogger, errorMessage } from "../lib/logger";
import { planAddonsOffered } from "../services/plan-addons-offer";
import { noValueStock } from "../services/value-capacity";
import { wakerLocations } from "../services/wakers";
import type { AppDeps, AppEnv } from "../types";

const log = createLogger("routes.catalog");
const WAKER_LOCATIONS_TTL_MS = 30_000;
/** What the answer depends on: a request with an API key sees more (#194). */
const CATALOG_VARY = [
	CLIENT_CAPABILITIES_HEADER,
	"Authorization",
	API_KEY_HEADER,
].join(", ");

/** Public billing vocabulary (matches `GameServerDto.billing.mode`). */
export type PublicBillingMode = "subscription" | "usage" | "free";

export interface CatalogResponse {
	/**
	 * Every add-on of the catalog with price, credits price, status, how it
	 * can be paid and whether the platform offers it now, plus what every
	 * server includes (optional, new; older clients ignore it).
	 */
	addonCatalog?: AddonCatalogEntryDto[];
	/** Server add-ons and whether the platform sells them (optional, new). */
	addons?: CatalogAddonDto[];
	billingMode: PublicBillingMode;
	/** v4: optional platform services (clients hide what is off). */
	features?: CatalogFeatures;
	games: GameDefinition[];
	/**
	 * The price zone of each listed location, the key into a plan's
	 * `zonePrices` (issue #106; optional, new).
	 */
	locationPriceZones?: LocationPriceZones;
	/**
	 * The open regions only (`isLocationOpen`); closed ones are never listed.
	 * Each Azure region carries its `pingUrl` (#83), the address browsers
	 * time to show their delay to it.
	 */
	locations: LocationInfo[];
	/**
	 * The ids of the open locations (`openLocationsFor` at API start;
	 * optional, new): clients install them (`installCatalogPrices`), so their
	 * `isLocationOpen` follows the API.
	 */
	openLocations?: LocationId[];
	/**
	 * Plans that can run at least one game. Each plan's own prices are the
	 * Europe base; `zonePrices` has them in every price zone that sells the
	 * plan (issue #106; optional, new).
	 */
	plans: (Plan & {
		supportedGames: string[];
		zonePrices?: PlanPricesByZone;
	})[];
	/** The live price book (optional, new; clients install it). */
	priceBook?: PriceBook;
	/** Items paused for new sales by the price watch (optional, new). */
	salePauses?: SalePauses;
	/** Locations with a live waker VM (wake-on-connect available, F1). */
	wakerLocations?: LocationId[];
}

export function buildCatalog(billingMode: BillingMode): CatalogResponse {
	const plans = PLAN_LIST.map((plan) => ({
		...plan,
		// Closed regions are not named in the public catalog.
		locations: openLocationsOf(plan.locations),
		supportedGames: OFFERED_GAME_LIST.filter((game) =>
			planSupportsGame(plan, game)
		).map((g) => g.id),
		zonePrices: planPricesByZone(plan),
	}))
		.filter((plan) => plan.supportedGames.length > 0)
		.sort((a, b) => a.priceMonthlyCents - b.priceMonthlyCents);
	const locations = openLocationList();
	return {
		billingMode: billingMode === "disabled" ? "free" : billingMode,
		games: [...OFFERED_GAME_LIST],
		locationPriceZones: locationPriceZones(locations),
		locations,
		openLocations: [...currentOpenLocations()],
		plans,
	};
}

type CatalogConfig = Pick<
	AppConfig,
	| "backupS3"
	| "billingMode"
	| "curseforgeApiKey"
	| "dnsZone"
	| "aiProvider"
	| "anthropicApiKey"
	| "googleApiKey"
	| "openrouterApiKey"
	| "polarLiveAddonMeters"
	| "polarProducts"
	| "signupsPaused"
	| "stableIp"
	| "startsPaused"
	| "support"
	| "trialEnabled"
	| "turnstile"
	| "wakerServerIds"
	| "wakerToken"
>;

/** `CatalogResponse.features` (v4, v5 additions). */
export function catalogFeatures(config: CatalogConfig): CatalogFeatures {
	return {
		// v7: the AI assistant is configured (issue #9: the key of AI_PROVIDER).
		assistant: aiApiKey(config) !== null,
		curseforge: config.curseforgeApiKey !== null,
		dnsZone: config.dnsZone,
		legalVersion: LEGAL_VERSION,
		offsiteBackups: config.backupS3 !== null,
		publicStatus: config.dnsZone !== null,
		sftp: true,
		// SIGNUPS_PAUSED: the web shows the waitlist, not the sign-up form.
		...(config.signupsPaused ? { signupsPaused: true } : {}),
		// SERVER_STARTS_PAUSED: clients show the pause text, not Start or Create.
		startsPaused: config.startsPaused,
		staticIpAddon: staticIpAddonOffered(config),
		statusPageUrl: config.support.statusPageUrl,
		supportDiscordUrl: config.support.discordUrl,
		supportEmail: config.support.email,
		trial: config.trialEnabled,
		turnstileSiteKey: config.turnstile.secretKey
			? config.turnstile.siteKey
			: null,
		vanityDomains: config.dnsZone !== null,
		waitlist: true,
		// Plan add-ons: only where billing can charge them (absent with billing off).
		...(planAddonsOffered(config) ? { planAddons: true } : {}),
	};
}

/**
 * `GET /api/catalog` (public) and `GET /api/catalog/minecraft/versions`
 * (F7), as Effects.
 */
export function createCatalogRoutes(deps: AppDeps) {
	const { config, versions } = deps;
	const buildFullCatalog = () => ({
		...buildCatalog(config.billingMode),
		addonCatalog: addonCatalogAnswer(config),
		addons: catalogAddons(config),
		features: catalogFeatures(config),
	});
	// Rebuilt when the price book or the open locations change (the plan
	// and add-on prices follow the live book; see `@alchemy/shared/price-book`).
	let built: {
		book: PriceBook;
		catalog: ReturnType<typeof buildFullCatalog>;
		open: readonly LocationId[];
	} | null = null;
	const currentCatalog = () => {
		const book = currentPriceBook();
		const open = currentOpenLocations();
		if (!built || built.book !== book || built.open !== open) {
			built = { book, catalog: buildFullCatalog(), open };
		}
		return built.catalog;
	};
	let wakers: { at: number; locations: LocationId[] } | null = null;
	const currentWakers = async (): Promise<LocationId[]> => {
		if (wakers && Date.now() - wakers.at < WAKER_LOCATIONS_TTL_MS) {
			return wakers.locations;
		}
		try {
			const locations = await wakerLocations(config);
			wakers = { at: Date.now(), locations };
			return locations;
		} catch (error) {
			log.warn("waker locations lookup failed", {
				error: errorMessage(error),
			});
			return wakers?.locations ?? [];
		}
	};
	const app = new Hono<AppEnv>();
	const routes = effectRoutes(deps);
	app.get(
		"/",
		routes.handle(
			Effect.gen(function* () {
				const c = yield* HonoContext;
				c.header("Cache-Control", "public, max-age=60");
				c.header("Vary", CATALOG_VARY);
				const catalog = currentCatalog();
				// v5: pre-v5 clients parse plan ids strictly (no Colossus for them).
				const capabilities = currentClientCapabilities();
				// More games: clients without `games-v8` parse game ids strictly, so
				// they get neither the newer games nor their ids in `supportedGames`.
				// Plans v9: clients without `plans-v9` get the plan id they know.
				const games = gamesForClient(catalog.games, capabilities).map((game) =>
					capabilities.has("plans-v9")
						? game
						: { ...game, recommendedPlan: v5PlanId(game.recommendedPlan) }
				);
				const gameIds = new Set<string>(games.map((game) => game.id));
				const seen = (location: LocationId) =>
					locationVisibleToClient(location, capabilities);
				const plans = plansForClient(catalog.plans, capabilities)
					.map((plan) => {
						const locations = plan.locations.filter(seen);
						return {
							...plan,
							locations,
							supportedGames: plan.supportedGames.filter((id) =>
								gameIds.has(id)
							),
							// Only the zones of the locations this client sees.
							zonePrices: planPricesByZone({ ...plan, locations }),
						};
					})
					.filter((plan) => plan.supportedGames.length > 0);
				return c.json({
					...catalog,
					...locationsForClient(catalog, capabilities),
					games,
					plans,
					// The live price book and sale pauses (optional, new).
					priceBook: currentPriceBook(),
					salePauses: currentSalePauses(),
					wakerLocations: yield* attempt(() => currentWakers()),
				});
			})
		)
	);
	// Issue #99: the Value offers and whether each is in stock in each open
	// Azure region right now (`ValueStockResponse`; empty where no Value is sold).
	app.get(
		"/value",
		routes.handle(
			Effect.gen(function* () {
				const c = yield* HonoContext;
				c.header("Cache-Control", "public, max-age=60");
				const value = deps.valueCapacity;
				return c.json(
					value ? yield* attempt(() => value.stock()) : noValueStock()
				);
			})
		)
	);
	if (versions) {
		app.get(
			"/minecraft/versions",
			routes.handle(
				Effect.gen(function* () {
					const c = yield* HonoContext;
					const { snapshots, type } = yield* queryParams(
						MinecraftVersionsQuerySchema
					);
					c.header("Cache-Control", "public, max-age=300");
					return c.json(yield* attempt(() => versions.list(type, snapshots)));
				})
			)
		);
	}
	return app;
}

/**
 * The catalog's locations as a client with `capabilities` parses them:
 * clients without `regions-azure` read location ids strictly, so they get
 * no Azure region, and no `openLocations` at all when none is left (the
 * field needs one entry; they then keep their built-in default).
 */
export function locationsForClient(
	catalog: Pick<CatalogResponse, "locations" | "openLocations">,
	capabilities: ReadonlySet<ClientCapability>
): Pick<CatalogResponse, "locationPriceZones" | "locations" | "openLocations"> {
	const seen = (location: LocationId) =>
		locationVisibleToClient(location, capabilities);
	const openLocations = (catalog.openLocations ?? []).filter(seen);
	const locations = catalog.locations.filter((location) => seen(location.id));
	return {
		locationPriceZones: locationPriceZones(locations),
		locations,
		openLocations: openLocations.length > 0 ? openLocations : undefined,
	};
}
