import { GameServer } from "@alchemy/db/models/game-server.model";

/**
 * Account add-ons (priority support) are billed on the account's usage
 * invoice, so they need a usage-billed server to ride on: one that is paid
 * (out of its first checkout) and not deleted. Both the purchase check and
 * the account meter read it here.
 */

const PAYING = {
	"billing.mode": "usage",
	deletedAt: null,
	status: { $nin: ["deleted", "pending_payment"] },
} as const;

/** Whether the account has a paid, usage-billed server now. */
export async function accountHasUsageServer(
	accountId: string
): Promise<boolean> {
	return Boolean(await GameServer.exists({ ...PAYING, userId: accountId }));
}

/**
 * When the account's last usage-billed server went: null while one is still
 * billed; the newest deletion time of its usage servers otherwise, or `now`
 * when none was deleted (it left usage billing instead).
 */
export async function usageServersGoneAt(
	accountId: string,
	now: Date
): Promise<Date | null> {
	if (await accountHasUsageServer(accountId)) {
		return null;
	}
	const last = await GameServer.findOne({
		"billing.mode": "usage",
		deletedAt: { $ne: null },
		userId: accountId,
	})
		.sort({ deletedAt: -1 })
		.select({ deletedAt: 1 })
		.lean()
		.exec();
	return last?.deletedAt ?? now;
}
