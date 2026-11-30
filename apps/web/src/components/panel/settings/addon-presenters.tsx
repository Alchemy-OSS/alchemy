"use client";

import type { AddonId } from "@alchemy/shared/addons";
import {
	type CatalogFeatures,
	type GameServerDto,
	hasStaticIp,
	staticIpRestartQueued,
	type UpdateServerInput,
} from "@alchemy/shared/api";
import type { ComponentType } from "react";

import { StaticIpCheckoutButton } from "@/components/static-ip-checkout-button";
import type { BillingMode } from "@/lib/plans-view";
import {
	STATIC_IP_PENDING_NOTE,
	staticIpBillingNote,
	staticIpChangeRestarts,
	staticIpCheckoutPending,
	staticIpConfirmText,
	WITHOUT_STATIC_IP_NOTE,
} from "@/lib/static-ip";

/**
 * The panel side of one add-on (`@alchemy/shared/addons`): its own copy,
 * checkout button and the fallback for APIs that do not send
 * `GameServerDto.addons` yet. Name, sentence and prices come from the
 * catalog; the Add-ons card shows every add-on that has a presenter here.
 */
export interface AddonPresenter {
	/** Button and dialog action ("Add static IP"). */
	actionLabel: (enable: boolean) => string;
	/** Page anchor of the row (other cards link to it). */
	anchor: string;
	/** Fine print under the price: how it is billed. */
	billingNote: (mode: BillingMode) => string;
	/** Opens the add-on's own checkout when it is still unpaid. */
	CheckoutButton: ComponentType<{ disabled: boolean; serverId: string }>;
	/** Text of the confirm dialog. */
	confirmText: (input: {
		billingNote: string;
		enable: boolean;
		server: GameServerDto;
	}) => string;
	/** Title of the confirm dialog. */
	confirmTitle: (enable: boolean) => string;
	/** Toast prefix when the switch fails. */
	errorPrefix: string;
	/** Older APIs (no `addons`): whether the card offers it. */
	legacyAvailable: (
		server: GameServerDto,
		features: CatalogFeatures
	) => boolean;
	/** Older APIs (no `addons`): whether it is on. */
	legacyOn: (server: GameServerDto) => boolean;
	/** Older APIs (no `addons`): the PATCH body that switches it. */
	legacyPatch: (enable: boolean) => UpdateServerInput;
	/** Older APIs (no `addons`): whether its checkout is still unpaid. */
	legacyPending: (server: GameServerDto) => boolean;
	/** Added to the sentence while it is off. */
	offNote: string;
	/** Added to the sentence while its checkout is unpaid. */
	pendingNote: string;
	/** Toast after a switch. */
	successText: (enable: boolean, next: GameServerDto) => string;
}

/** Static IP + wake-on-connect (v5 B2): the copy of the former Static IP card. */
const STATIC_IP_PRESENTER: AddonPresenter = {
	actionLabel: (enable) => (enable ? "Add static IP" : "Remove static IP"),
	anchor: "static-ip",
	billingNote: staticIpBillingNote,
	CheckoutButton: StaticIpCheckoutButton,
	confirmText: ({ billingNote, enable, server }) =>
		staticIpConfirmText({
			billingNote,
			enable,
			restarts: staticIpChangeRestarts(server),
		}),
	confirmTitle: (enable) =>
		enable ? "Add a static IP?" : "Remove the static IP?",
	errorPrefix: "Could not change the static IP",
	legacyAvailable: (server, features) =>
		server.staticIp !== undefined &&
		!server.trial &&
		features.staticIpAddon === true,
	legacyOn: hasStaticIp,
	legacyPatch: (enable) => ({ staticIp: enable }),
	legacyPending: (server) =>
		!hasStaticIp(server) && staticIpCheckoutPending(server),
	offNote: WITHOUT_STATIC_IP_NOTE,
	pendingNote: STATIC_IP_PENDING_NOTE,
	successText: (enable, next) => {
		const restart = staticIpRestartQueued(next)
			? " It restarts to apply the change."
			: "";
		return enable
			? `Static IP added. The server is moving to its new address.${restart}`
			: `Static IP removed. The server is moving to a new address.${restart}`;
	},
};

/**
 * Add-ons the owner switches here. Extra storage has none: it follows the
 * plan (Settings, Plan card), so the add-ons card does not list it.
 */
export const ADDON_PRESENTERS: Partial<Record<AddonId, AddonPresenter>> = {
	"static-ip": STATIC_IP_PRESENTER,
};
