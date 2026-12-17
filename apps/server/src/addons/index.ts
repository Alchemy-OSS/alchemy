import {
	type AddonCatalogEntry,
	type AddonCatalogEntryDto,
	addonCatalogEntryDto,
	getCatalogEntry,
	RELEASED_ADDON_CATALOG,
} from "@alchemy/shared/addon-catalog";
import {
	ADDON_UNAVAILABLE_PLAN_TYPE,
	ADDONS,
	addonOfferedOnServer,
	type CatalogAddonDto,
	type ServerAddonDto,
} from "@alchemy/shared/addons";

import { outsideBilling } from "../lib/adopted";
import { extraStorageHandler } from "./extra-storage";
import { planCharge } from "./plan-billing";
import { staticIpHandler } from "./static-ip";
import type {
	AddonCatalogConfig,
	AddonConfig,
	AddonHandler,
	AddonServerRecord,
	AddonStatusSource,
} from "./types";

/** One handler per catalog entry, in catalog order. */
export const ADDON_HANDLERS: readonly AddonHandler[] = [
	staticIpHandler,
	extraStorageHandler,
];

const BY_ID = new Map<string, AddonHandler>(
	ADDON_HANDLERS.map((handler) => [handler.addon.id, handler])
);

// Every catalog entry needs its handler (caught at boot, not at the first switch).
for (const addon of ADDONS) {
	if (!BY_ID.has(addon.id)) {
		throw new Error(`Add-on "${addon.id}" has no handler`);
	}
}

export function addonHandler(id: string): AddonHandler | undefined {
	return BY_ID.get(id);
}

/**
 * Status sources of add-ons without a switch handler (resource add-ons
 * such as databases), registered by their own branches.
 */
const STATUS_SOURCES = new Map<string, AddonStatusSource>();

/**
 * Lets an add-on branch report, per server, whether its add-on is on and
 * how many things the server has, without the catalog code knowing it.
 * Call it at the top level of the add-on's module (so it runs at import,
 * before the first DTO is built). Returns a function that removes the
 * source again (tests).
 *
 * Refused: an id that is not a sold catalog entry, an add-on that already
 * has a switch handler (it reports through the handler), a second source.
 */
export function registerAddonStatus(
	id: string,
	source: AddonStatusSource
): () => void {
	const entry = getCatalogEntry(id);
	if (!entry || entry.included) {
		throw new Error(`"${id}" is not a sold add-on of the catalog`);
	}
	if (BY_ID.has(id)) {
		throw new Error(`Add-on "${id}" reports through its switch handler`);
	}
	if (STATUS_SOURCES.has(id)) {
		throw new Error(`Add-on "${id}" already has a status source`);
	}
	STATUS_SOURCES.set(id, source);
	return () => {
		if (STATUS_SOURCES.get(id) === source) {
			STATUS_SOURCES.delete(id);
		}
	};
}

/**
 * Registered status sources of released add-ons, in catalog order. An
 * unreleased add-on is not named in any server's answer.
 */
function statusSources(): [AddonCatalogEntry, AddonStatusSource][] {
	return RELEASED_ADDON_CATALOG.flatMap((entry) => {
		const source = STATUS_SOURCES.get(entry.id);
		return source
			? [[entry, source] as [AddonCatalogEntry, AddonStatusSource]]
			: [];
	});
}

/** Whether a registered (non handler) add-on is sold now. */
function sourceOffered(
	entry: AddonCatalogEntry,
	source: AddonStatusSource,
	config: AddonConfig
): boolean {
	return entry.status === "available" && (source.offered?.(config) ?? true);
}

/** The ids the platform sells right now. */
export function offeredAddonIds(config: AddonConfig): string[] {
	const handled: string[] = ADDON_HANDLERS.filter((handler) =>
		handler.offered(config)
	).map((handler) => handler.addon.id);
	const registered = statusSources()
		.filter(([entry, source]) => sourceOffered(entry, source, config))
		.map(([entry]) => entry.id);
	return [...handled, ...registered];
}

/**
 * Whether the server's billing cannot carry a switched add-on that the
 * platform would sell under usage billing: subscription billing refuses
 * add-ons paid with the plan (`planCharge`), and the switched add-ons have
 * no other way of paying. Trials and platform limits have their own
 * refusals, so they are never reported as this.
 */
function refusedByPlanType(
	handler: AddonHandler,
	server: AddonServerRecord,
	config: AddonConfig | undefined
): boolean {
	if (!config || server.trial?.active === true) {
		return false;
	}
	return (
		planCharge(config.billingMode, server.billing?.mode ?? null) ===
			"refused" && handler.offered({ ...config, billingMode: "usage" })
	);
}

/**
 * The one answer to "which add-ons are on for this server": per catalog
 * entry, on / pending (from the record) and available (the platform sells
 * it and the catalog offers it on this server). `offered` comes from
 * {@link offeredAddonIds}. Add-ons registered with
 * {@link registerAddonStatus} follow the handler add-ons, with their
 * count as `quantity`. With `config`, a switched add-on the server's kind
 * of billing cannot carry (subscription billing) is unavailable with
 * `unavailableReason` {@link ADDON_UNAVAILABLE_PLAN_TYPE}; registered
 * add-ons can still be paid with credits there, and a purchase with the
 * plan answers 409 `addon_plan_type_unavailable`.
 */
export function serverAddons(
	server: AddonServerRecord,
	offered: readonly string[],
	config?: AddonConfig
): ServerAddonDto[] {
	const trial = server.trial?.active === true;
	const handled = ADDON_HANDLERS.map((handler) => {
		const planType = refusedByPlanType(handler, server, config);
		return {
			// Complimentary and adopted servers take no switched add-on
			// (`assertNotComplimentary`).
			available:
				!(planType || outsideBilling(server)) &&
				offered.includes(handler.addon.id) &&
				addonOfferedOnServer(handler.addon, { trial }),
			id: handler.addon.id,
			on: handler.isOn(server),
			// No add-on waits for a checkout of its own any more.
			pending: false,
			// Add-ons sold by quantity (extra storage): `quantity`, `dataDiskGb`.
			...handler.dtoFields?.(server),
			...(planType ? { unavailableReason: ADDON_UNAVAILABLE_PLAN_TYPE } : {}),
		};
	});
	const registered = statusSources().map(([entry, source]) => {
		const { count, on } = source.status(server);
		return {
			available:
				offered.includes(entry.id) && addonOfferedOnServer(entry, { trial }),
			id: entry.id,
			on,
			pending: false,
			...(count === undefined
				? {}
				: { quantity: Math.max(0, Math.floor(count)) }),
		};
	});
	return [...handled, ...registered];
}

/** `CatalogResponse.addons`: the public catalog with what the platform sells. */
export function catalogAddons(config: AddonConfig): CatalogAddonDto[] {
	return ADDON_HANDLERS.map(({ addon, offered }) => ({
		description: addon.description,
		id: addon.id,
		name: addon.name,
		notOfferedOn: [...addon.notOfferedOn],
		offered: offered(config),
		permission: addon.permission,
		priceHourlyCents: addon.priceHourlyCents,
		priceMonthlyCents: addon.priceMonthlyCents,
		...(addon.unit ? { unit: addon.unit } : {}),
	}));
}

/**
 * Whether the platform provides a catalog entry now: a handler's own rule,
 * a registered source's rule, the service behind an included entry, and
 * false for an add-on whose code is not here yet.
 */
export function catalogEntryOffered(
	entry: AddonCatalogEntry,
	config: AddonCatalogConfig
): boolean {
	if (entry.status !== "available") {
		return false;
	}
	const handler = BY_ID.get(entry.id);
	if (handler) {
		return handler.offered(config);
	}
	const source = STATUS_SOURCES.get(entry.id);
	if (source) {
		return sourceOffered(entry, source, config);
	}
	switch (entry.id) {
		case "server-address":
		case "custom-domain":
			return config.dnsZone !== null;
		case "offsite-backup-copies":
			return config.backupS3 !== null;
		default:
			return false;
	}
}

/**
 * `CatalogResponse.addonCatalog` (optional, new): every released catalog
 * entry with its price, status, how it can be paid and whether the
 * platform offers it now. Older clients ignore it.
 */
export function addonCatalogAnswer(
	config: AddonCatalogConfig
): AddonCatalogEntryDto[] {
	return RELEASED_ADDON_CATALOG.map((entry) =>
		addonCatalogEntryDto(entry, catalogEntryOffered(entry, config))
	);
}

export type {
	AddonHandler,
	AddonServerStatus,
	AddonStatusSource,
	AddonUpdate,
} from "./types";
