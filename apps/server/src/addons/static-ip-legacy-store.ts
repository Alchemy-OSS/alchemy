import { toObjectId } from "@alchemy/db/ids";
import { GameServer } from "@alchemy/db/models/game-server.model";
import type { Types } from "mongoose";

import { logActivity } from "../services/activity";
import { applyStaticIpToStack } from "../services/network";
import { findUser } from "../services/users";
import type { AppDeps } from "../types";
import type {
	LegacyOwner,
	LegacyServer,
	LegacyStaticIpDeps,
	LegacyStaticIpStore,
} from "./static-ip-legacy";

/** Statuses of a server that no longer has a Floating IP to bill. */
const GONE = ["deleted", "deleting"];

/**
 * A pre-v5 server billed by `mode` that still has its free Floating IP:
 * no stored add-on flag (null matches a missing field too), not a trial and
 * not adopted (its address is its operator's).
 */
function legacyFilter(mode: string): Record<string, unknown> {
	return {
		adopted: null,
		"billing.mode": mode,
		staticIp: null,
		status: { $nin: GONE },
		"trial.active": { $ne: true },
	};
}

interface ServerLean {
	_id: Types.ObjectId;
	name: string;
	userId: string;
}

const toLegacy = (server: ServerLean): LegacyServer => ({
	id: server._id.toString(),
	name: server.name,
});

/** The notice sweep's storage on MongoDB, for servers billed by `mode`. */
export function mongoLegacyStaticIpStore(mode: string): LegacyStaticIpStore {
	return {
		async claimNotice(serverIds, at) {
			const ids = serverIds.map(toObjectId);
			const unnoticed = await GameServer.find({
				...legacyFilter(mode),
				_id: { $in: ids },
				"billing.staticIpNoticeAt": null,
			})
				.select({ _id: 1 })
				.lean<{ _id: Types.ObjectId }[]>()
				.exec();
			const claimed = unnoticed.map((server) => server._id);
			if (claimed.length === 0) {
				return [];
			}
			await GameServer.updateMany(
				{ _id: { $in: claimed }, "billing.staticIpNoticeAt": null },
				{ $set: { "billing.staticIpNoticeAt": at } }
			).exec();
			return claimed.map((id) => id.toString());
		},
		async listUnbought(noticeBefore) {
			const servers = await GameServer.find({
				...legacyFilter(mode),
				"billing.staticIpNoticeAt": { $lte: noticeBefore },
				"billing.staticIpSubscriptionId": null,
			})
				.select({ _id: 1, name: 1, userId: 1 })
				.lean<ServerLean[]>()
				.exec();
			return servers.map(toLegacy);
		},
		async listUnnoticed() {
			const servers = await GameServer.find({
				...legacyFilter(mode),
				"billing.staticIpNoticeAt": null,
			})
				.select({ _id: 1, name: 1, userId: 1 })
				.sort({ createdAt: 1 })
				.lean<ServerLean[]>()
				.exec();
			const owners = new Map<string, LegacyOwner>();
			for (const server of servers) {
				const owner = owners.get(server.userId) ?? {
					servers: [],
					userId: server.userId,
				};
				owner.servers.push(toLegacy(server));
				owners.set(server.userId, owner);
			}
			return [...owners.values()];
		},
		async ownerEmail(userId) {
			return (await findUser(userId))?.email ?? null;
		},
		async releaseNotice(serverIds, at) {
			await GameServer.updateMany(
				{
					_id: { $in: serverIds.map(toObjectId) },
					"billing.staticIpNoticeAt": at,
				},
				{ $set: { "billing.staticIpNoticeAt": null } }
			).exec();
		},
	};
}

/** Production wiring of the notice sweep (maintenance chore). */
export function legacyStaticIpDeps(
	deps: Pick<AppDeps, "billing" | "config" | "email" | "queue" | "store">
): LegacyStaticIpDeps | null {
	const { mode } = deps.billing;
	if (mode === "disabled") {
		return null;
	}
	return {
		activity: logActivity,
		email: deps.email,
		mode,
		store: mongoLegacyStaticIpStore(mode),
		turnOff: async (serverId) => {
			const updated = await deps.store.update(
				serverId,
				{ $set: { "autoWake.enabled": false, staticIp: false } },
				{
					...legacyFilter(mode),
					"billing.staticIpSubscriptionId": null,
				}
			);
			if (!updated) {
				return false;
			}
			await applyStaticIpToStack(deps, updated, "static IP disabled");
			return true;
		},
		webUrl: deps.config.publicWebUrl,
	};
}
