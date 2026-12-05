import {
	GameServer,
	type GameServerFields,
} from "@alchemy/db/models/game-server.model";
import { planZoneKey } from "@alchemy/shared/location-prices";
import { type LocationId, priceZoneOf } from "@alchemy/shared/plans";
import { addonUnit, planUnit } from "@alchemy/shared/price-watch/items";

import { ADDON_HANDLERS } from "../addons";
import { billedAddonIds } from "../billing/metered-addons";
import { findUsers } from "../services/users";

/**
 * Who pays for what: the Polar subscriptions of existing servers, as the
 * price watch needs them (notices of a price rise, and alerts naming the
 * subscriptions that now earn below the floor).
 */

export type PaidMode = "subscription" | "usage";

/** One Polar subscription of a server. */
export interface SubscriptionRef {
	/** Add-ons metered on a usage plan subscription. */
	addonsOn: string[];
	currentPeriodEnd: Date | null;
	location: string;
	mode: PaidMode;
	/**
	 * The Polar product it pays: `plan:<id>` (usage, or a subscription in
	 * Europe), `plan:<id>:<zone>` (a subscription in another price zone,
	 * `planZoneKey`) or `addon:<id>`.
	 */
	productKey: string;
	serverId: string;
	serverName: string;
	subscriptionId: string;
	userId: string;
}

type ServerRecord = Pick<
	GameServerFields,
	"billing" | "location" | "name" | "planId" | "userId"
> &
	Partial<GameServerFields> & { _id: { toString: () => string } };

/** The subscriptions of one server: its plan's and (subscription mode) each add-on's. */
export function subscriptionRefs(server: ServerRecord): SubscriptionRef[] {
	const { billing } = server;
	if (billing.mode !== "subscription" && billing.mode !== "usage") {
		return [];
	}
	const base = {
		currentPeriodEnd: billing.currentPeriodEnd ?? null,
		location: server.location,
		mode: billing.mode,
		serverId: server._id.toString(),
		serverName: server.name,
		userId: server.userId,
	};
	const refs: SubscriptionRef[] = [];
	if (billing.subscriptionId) {
		refs.push({
			...base,
			addonsOn: billing.mode === "usage" ? billedAddonIds(server) : [],
			// Subscription billing sells a product per plan and price zone;
			// usage billing one per plan (its meters price every zone).
			productKey:
				billing.mode === "subscription"
					? planZoneKey(
							server.planId,
							priceZoneOf(server.location as LocationId).id
						)
					: `plan:${server.planId}`,
			subscriptionId: billing.subscriptionId,
		});
	}
	if (billing.mode === "subscription") {
		for (const handler of ADDON_HANDLERS) {
			if (!handler.subscription) {
				continue;
			}
			const { subscriptionId } = handler.subscription.read(server);
			if (subscriptionId) {
				refs.push({
					...base,
					addonsOn: [],
					productKey: `addon:${handler.addon.id}`,
					subscriptionId,
				});
			}
		}
	}
	return refs;
}

/** The price watch unit a subscription pays for (`plan:spark:eu`, `addon:static-ip`). */
export function unitOf(ref: SubscriptionRef): string {
	const [kind, id = ""] = ref.productKey.split(":");
	return kind === "addon"
		? addonUnit(id)
		: planUnit(id, priceZoneOf(ref.location as LocationId).id);
}

/** Every unit a subscription pays for: its own, plus a usage plan's metered add-ons. */
export function unitsOf(ref: SubscriptionRef): string[] {
	return [unitOf(ref), ...ref.addonsOn.map(addonUnit)];
}

/** Subscriptions per unit, counting a usage plan's metered add-ons too. */
export function countByUnit(
	refs: readonly SubscriptionRef[]
): Map<string, number> {
	const counts = new Map<string, number>();
	for (const ref of refs) {
		for (const unit of unitsOf(ref)) {
			counts.set(unit, (counts.get(unit) ?? 0) + 1);
		}
	}
	return counts;
}

export interface SubscriptionDirectory {
	/** Every live subscription of a paid server. */
	all: () => Promise<SubscriptionRef[]>;
	/** The subscription as it is now (null: gone, or the server was deleted). */
	find: (subscriptionId: string) => Promise<SubscriptionRef | null>;
	/** Owners' email addresses by user id. */
	owners: (userIds: readonly string[]) => Promise<Map<string, string>>;
}

const LIVE = { deletedAt: null } as const;

/** The MongoDB directory (`gameservers`, Better Auth `user`). */
export const mongoSubscriptions: SubscriptionDirectory = {
	async all() {
		const paths = ADDON_HANDLERS.flatMap((handler) =>
			handler.subscription
				? [{ [handler.subscription.paths.subscriptionId]: { $type: "string" } }]
				: []
		);
		const servers = await GameServer.find({
			...LIVE,
			$or: [{ "billing.subscriptionId": { $type: "string" } }, ...paths],
		})
			.lean()
			.exec();
		return servers.flatMap((server) => subscriptionRefs(server));
	},
	async find(subscriptionId) {
		const paths = ADDON_HANDLERS.flatMap((handler) =>
			handler.subscription
				? [{ [handler.subscription.paths.subscriptionId]: subscriptionId }]
				: []
		);
		const server = await GameServer.findOne({
			...LIVE,
			$or: [{ "billing.subscriptionId": subscriptionId }, ...paths],
		})
			.lean()
			.exec();
		return (
			(server ? subscriptionRefs(server) : []).find(
				(ref) => ref.subscriptionId === subscriptionId
			) ?? null
		);
	},
	async owners(userIds) {
		const users = await findUsers(userIds);
		return new Map(
			[...users].flatMap(([id, user]) => (user.email ? [[id, user.email]] : []))
		);
	},
};
