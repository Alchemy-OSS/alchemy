import { AccountLimit } from "@alchemy/db/models/account-limit.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import type {
	AccountServerLimitDto,
	SetAccountServerLimitInput,
} from "@alchemy/shared/account-limits";

import { forbidden, notFound } from "../lib/errors";
import { createLogger } from "../lib/logger";
import type { AppDeps } from "../types";
import { logAccountActivity } from "./activity";
import { findUser } from "./users";

/**
 * How many servers an account may own (#108): `MAX_SERVERS_PER_USER`, or
 * the higher limit an operator set for this one account.
 */

const log = createLogger("server-limit");

type LimitConfig = Pick<AppDeps["config"], "maxServersPerUser">;

export async function serverLimitFor(
	userId: string,
	config: LimitConfig
): Promise<number> {
	const own = await AccountLimit.findById(userId).lean().exec();
	return Math.max(config.maxServersPerUser, own?.maxServers ?? 0);
}

/** 403 when an account that owns `count` servers may not own another one. */
export function assertRoomForServer(count: number, limit: number): void {
	if (count >= limit) {
		throw forbidden(`You can have at most ${limit} servers`);
	}
}

/** Servers the account owns now (deleted ones do not count). */
export function countOwnedServers(userId: string): Promise<number> {
	return GameServer.countDocuments({
		status: { $ne: "deleted" },
		userId,
	}).exec();
}

/** The limit of the create route, for the new owner of a handed over server. */
export async function assertBelowServerLimit(
	userId: string,
	config: LimitConfig
): Promise<void> {
	const [count, limit] = await Promise.all([
		countOwnedServers(userId),
		serverLimitFor(userId, config),
	]);
	assertRoomForServer(count, limit);
}

async function assertAccount(userId: string): Promise<void> {
	if (!(await findUser(userId))) {
		throw notFound("Account not found");
	}
}

export async function accountServerLimit(
	userId: string,
	config: LimitConfig
): Promise<AccountServerLimitDto> {
	await assertAccount(userId);
	const [own, maxServers, servers] = await Promise.all([
		AccountLimit.findById(userId).lean().exec(),
		serverLimitFor(userId, config),
		countOwnedServers(userId),
	]);
	return {
		defaultMaxServers: config.maxServersPerUser,
		maxServers,
		raised: own
			? {
					maxServers: own.maxServers,
					reason: own.reason,
					updatedAt: own.updatedAt.toISOString(),
					updatedBy: own.updatedBy,
				}
			: null,
		servers,
		userId,
	};
}

/** Audit entry in the operator's own activity log, like the unpaid mark's. */
async function logLimitChange(change: {
	maxServers: number | null;
	operatorId: string;
	previous: number | null;
	reason: string | null;
	userId: string;
}): Promise<void> {
	const { maxServers, operatorId, previous, reason, userId } = change;
	log.info("account server limit changed by an operator", { ...change });
	await logAccountActivity({
		message:
			maxServers === null
				? `Server limit of account ${userId} is back to the default`
				: `Server limit of account ${userId} set to ${maxServers}: ${reason}`,
		metadata: { accountId: userId, maxServers, previous, reason },
		type: "account.server_limit_changed",
		userId: operatorId,
	});
}

export async function setAccountServerLimit(
	input: SetAccountServerLimitInput & { operatorId: string; userId: string }
): Promise<void> {
	const { maxServers, operatorId, reason, userId } = input;
	await assertAccount(userId);
	const before = await AccountLimit.findOneAndUpdate(
		{ _id: userId },
		{
			$set: {
				maxServers,
				reason,
				updatedAt: new Date(),
				updatedBy: operatorId,
			},
		},
		{ returnDocument: "before", upsert: true }
	)
		.lean()
		.exec();
	await logLimitChange({
		maxServers,
		operatorId,
		previous: before?.maxServers ?? null,
		reason,
		userId,
	});
}

/** Back to `MAX_SERVERS_PER_USER`; existing servers stay. */
export async function clearAccountServerLimit(
	userId: string,
	operatorId: string
): Promise<void> {
	await assertAccount(userId);
	const before = await AccountLimit.findByIdAndDelete(userId).lean().exec();
	if (before) {
		await logLimitChange({
			maxServers: null,
			operatorId,
			previous: before.maxServers,
			reason: null,
			userId,
		});
	}
}
