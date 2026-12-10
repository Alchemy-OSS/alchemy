import { serverStaticIp } from "@alchemy/db/dto";
import { getAddon, STATIC_IP_ADDON } from "@alchemy/shared/addons";
<<<<<<< HEAD
import { assertStartsAllowed } from "../lib/starts-paused";
=======
import {
	isLegacyStaticIp,
	legacyStaticIpBilled,
} from "@alchemy/shared/static-ip-notice";

import { ApiHttpError } from "../lib/errors";
>>>>>>> origin/eng/money-billing
import { assertConsent } from "../services/account-state";
import { logActivity } from "../services/activity";
import {
	applyStaticIpToStack,
	staticIpChangeRestarts,
} from "../services/network";
import {
	assertStaticIpAllowed,
	capacityUnavailable,
} from "../services/server-rules";
import { addonPlanTypeUnavailable, planCharge } from "./plan-billing";
import type { AddonConfig, AddonHandler, AddonUpdate } from "./types";

const entry = getAddon(STATIC_IP_ADDON.id);
if (!entry) {
	throw new Error("The add-on catalog has no static-ip entry");
}

/**
 * v5 B2: the Static IP add-on can be bought: the platform runs Floating
 * IPs and its billing puts the add-on on the server's own bill (usage
 * billing meters it; without billing nothing is charged). Subscription
 * billing cannot carry it: no add-on has a checkout of its own any more.
 */
export function staticIpAddonOffered(config: AddonConfig): boolean {
	return config.stableIp && config.billingMode !== "subscription";
}

/**
 * v5 B2: switch `staticIp`. On: trials and platforms without Floating IPs
 * refuse (409 `static_ip_unavailable`), the terms must be current, the
 * account needs a Floating IP left, and the server's billing must put the
 * add-on on the server's own bill (409 `addon_plan_type_unavailable` for a
 * subscription-billed server; never a checkout of its own).
 * Off: auto-wake goes off with it. Either way a network redeploy creates
 * or deletes the Floating IP.
 */
const planStaticIp: AddonHandler["plan"] = async (
	deps,
	server,
	enabled,
	user
) => {
	const current = serverStaticIp(server);
	const out: AddonUpdate = {
		addonId: STATIC_IP_ADDON.id,
		changes: [],
		disabled: false,
		on: current,
		set: {},
	};
	// Money review #5: a pre-v5 server keeps its Floating IP by buying the
	// add-on (subscription billing), although it reads as on already.
	const buyLegacy =
		enabled === true &&
		isLegacyStaticIp(server) &&
		server.billing?.mode === "subscription" &&
		deps.billing.enabled &&
		!server.billing?.staticIpSubscriptionId;
	if (enabled === undefined || (enabled === current && !buyLegacy)) {
		return out;
	}
	// Starts paused: the switch restarts a running server (hibernate + wake),
	// so it is refused before anything is saved or billed.
	if (staticIpChangeRestarts(server)) {
		assertStartsAllowed(deps.config);
	}
	if (!enabled) {
		out.on = false;
		out.disabled = true;
		out.set.staticIp = false;
		out.set["autoWake.enabled"] = false;
		out.set["billing.staticIpRequested"] = false;
		out.changes.push("Static IP disabled");
		return out;
	}
	assertStaticIpAllowed(server, deps.config);
	await assertConsent(user.id);
	// A pre-v5 server already has its Floating IP.
	if (!buyLegacy && (await deps.capacity.blockingNeeded({ floating_ips: 1 }))) {
		throw capacityUnavailable({
			location: server.location,
			planId: server.planId,
			reason: "account_limit",
		});
	}
	if (
		planCharge(deps.config.billingMode, server.billing?.mode ?? null) ===
		"refused"
	) {
		throw addonPlanTypeUnavailable();
	}
	out.on = true;
	out.set.staticIp = true;
	out.changes.push("Static IP enabled");
	return out;
};

/** v5 B2: the add-on's subscription (off) and activity after a switch. */
const afterStaticIpSave: AddonHandler["afterSave"] = async (
	deps,
	update,
	server,
	userId,
	restart
) => {
	const serverId = server._id.toString();
	const restartNote = restart
		? "; the server restarts (hibernate + wake) to apply it"
		: "";
	if (update.disabled) {
		// The add-on's own subscription (subscription billing) ends with it.
		await deps.billing.cancelStaticIp(server);
		await logActivity({
			message: `Static IP add-on turned off${restartNote}; the address may change when the server wakes`,
			metadata: { restart },
			serverId,
			type: "server.static_ip_disabled",
			userId,
		});
		return;
	}
	if (update.changes.length > 0) {
		deps.capacity.invalidate();
		await logActivity({
			message: `Static IP add-on turned on${restartNote}`,
			metadata: { restart },
			serverId,
			type: "server.static_ip_enabled",
			userId,
		});
	}
};

/** Static IP + wake-on-connect (v5 B2), the first catalog entry. */
export const staticIpHandler: AddonHandler = {
	addon: entry,
	afterSave: afterStaticIpSave,
	applyToStack: applyStaticIpToStack,
	assertAvailable: assertStaticIpAllowed,
	isOn: serverStaticIp,
	label: "Static IP",
	meter: {
		// Billed in every state while on. Pre-v5 servers (no stored flag)
		// are billed once their owner's notice period is over (money review #5).
		billed: (server) =>
			(server.staticIp === true && serverStaticIp(server)) ||
			legacyStaticIpBilled(server, new Date()),
		legacyJournalKey: "staticIp",
		recordKey: "StaticIp",
		select: { "billing.staticIpNoticeAt": 1, staticIp: 1, trial: 1 },
	},
	offered: staticIpAddonOffered,
	plan: planStaticIp,
	subscription: {
		activity: {
			canceled: "Static IP add-on subscription canceled",
		},
		logName: "static ip",
		offExtra: { "autoWake.enabled": false },
		/**
		 * v5 B2: the add-on subscription lapsed: the Static IP (and
		 * auto-wake) is off; apply it (a running server restarts once to
		 * release the Floating IP, which is no longer paid).
		 */
		onLapsed: async (deps, updated, serverId, reason, subscriptionId) => {
			const applied = updated
				? await applyStaticIpToStack(deps, updated, "static IP disabled")
				: null;
			const restart = applied?.apply === "restart";
			await logActivity({
				message: restart
					? `Static IP add-on ended (${reason}); the server restarts (hibernate + wake) to release it, and the address may change on every wake`
					: `Static IP add-on ended (${reason}); the address may change on the next wake`,
				metadata: { restart, subscriptionId },
				serverId,
				type: "server.static_ip_disabled",
			});
		},
		/** v5 B2: the add-on was paid: queue the redeploy that creates the Floating IP. */
		onPaid: async (deps, updated, subscriptionId) => {
			// Money review #5: a pre-v5 server that bought the add-on already
			// has its Floating IP: nothing to apply, no restart.
			const applied = updated.hetzner?.floatingIpId
				? null
				: await applyStaticIpToStack(deps, updated, "static IP enabled");
			const restart = applied?.apply === "restart";
			await logActivity({
				message: restart
					? "Static IP add-on enabled; the server restarts (hibernate + wake) to apply it"
					: "Static IP add-on enabled",
				metadata: { restart, subscriptionId },
				serverId: updated._id.toString(),
				type: "server.static_ip_enabled",
			});
		},
		paths: {
			checkoutId: "billing.staticIpCheckoutId",
			on: "staticIp",
			requested: "billing.staticIpRequested",
			subscriptionId: "billing.staticIpSubscriptionId",
		},
		read: (server) => ({
			checkoutId: server.billing?.staticIpCheckoutId ?? null,
			onStored: server.staticIp === true,
			requested: server.billing?.staticIpRequested === true,
			subscriptionId: server.billing?.staticIpSubscriptionId ?? null,
		}),
	},
};
