import {
	ADDONS,
	type AddonId,
	addonOfferedOnServer,
	type CatalogAddonDto,
	type ServerAddonDto,
} from "@alchemy/shared/addons";

import { extraStorageHandler } from "./extra-storage";
import { staticIpHandler } from "./static-ip";
import type { AddonConfig, AddonHandler, AddonServerRecord } from "./types";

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

/** The ids the platform sells right now. */
export function offeredAddonIds(config: AddonConfig): AddonId[] {
	return ADDON_HANDLERS.filter((handler) => handler.offered(config)).map(
		(handler) => handler.addon.id
	);
}

/**
 * The one answer to "which add-ons are on for this server": per catalog
 * entry, on / pending (from the record) and available (the platform sells
 * it and the catalog offers it on this server). `offered` comes from
 * {@link offeredAddonIds}.
 */
export function serverAddons(
	server: AddonServerRecord,
	offered: readonly string[]
): ServerAddonDto[] {
	const trial = server.trial?.active === true;
	return ADDON_HANDLERS.map((handler) => ({
		available:
			offered.includes(handler.addon.id) &&
			addonOfferedOnServer(handler.addon, { trial }),
		id: handler.addon.id,
		on: handler.isOn(server),
		pending: handler.isPending(server),
		// Add-ons sold by quantity (extra storage): `quantity`, `dataDiskGb`.
		...handler.dtoFields?.(server),
	}));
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

export type { AddonHandler, AddonUpdate } from "./types";
