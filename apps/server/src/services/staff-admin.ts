import { clearStaffMethods, staffMethods } from "@alchemy/db/staff-store";
import type {
	StaffListDto,
	StaffMemberDto,
} from "@alchemy/shared/staff-sign-in";
import mongoose, { type Types } from "mongoose";

import { createAccountEmails } from "../lib/account-email";
import { conflict, notFound } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import type { AppDeps } from "../types";
import { logAccountEvent } from "./account-security";

const log = createLogger("staff-admin");

interface StaffRow {
	_id: Types.ObjectId;
	email: string;
	name?: string | null;
}

/** The verified account of each admin address, by address. */
async function staffAccounts(
	adminEmails: ReadonlySet<string>
): Promise<Map<string, StaffRow>> {
	const rows = await mongoose.connection
		.collection<StaffRow & { emailVerified: boolean }>("user")
		.find(
			{ email: { $in: [...adminEmails] }, emailVerified: true },
			{ projection: { email: 1, name: 1 } }
		)
		.toArray();
	return new Map(rows.map((row) => [row.email.toLowerCase(), row]));
}

/** Every address of ADMIN_EMAILS and which method its account has set up. */
export async function listStaff(
	adminEmails: ReadonlySet<string>,
	callerId: string
): Promise<StaffListDto> {
	const accounts = await staffAccounts(adminEmails);
	const members = await Promise.all(
		[...adminEmails].sort().map(async (email): Promise<StaffMemberDto> => {
			const row = accounts.get(email);
			const id = row?._id.toString() ?? null;
			return {
				email,
				id,
				methods: id
					? await staffMethods(id)
					: { authenticator: false, passkey: false },
				name: row?.name ?? null,
				you: id === callerId,
			};
		})
	);
	return { members };
}

export interface ResetStaffInput {
	/** The admin doing it; null for the server command. */
	byUserId: string | null;
	reason: string;
	/** The account that lost its device. */
	target: { email: string; id: string; name: string };
}

/**
 * Remove an admin's authenticator, passkeys and codes, turn off their API
 * keys and sign them out everywhere, in the audit log of both and by mail to
 * the account.
 */
export async function resetStaffMember(
	deps: Pick<AppDeps, "config" | "email"> & {
		bus: Pick<
			AppDeps["bus"],
			"publishKeyChange" | "publishSessionsRevoked"
		> | null;
	},
	{ byUserId, reason, target }: ResetStaffInput
): Promise<void> {
	const apiKeys = await clearStaffMethods(target.id);
	deps.bus?.publishSessionsRevoked(target.id);
	for (const keyId of apiKeys) {
		deps.bus?.publishKeyChange(keyId);
	}
	await logAccountEvent(target.id, "account.two_step_reset", {
		by: byUserId ?? "server command",
		reason,
	});
	if (byUserId) {
		await logAccountEvent(byUserId, "account.staff_two_step_reset", {
			reason,
			targetUserId: target.id,
		});
	}
	const emails = createAccountEmails(deps.email, deps.config.publicWebUrl);
	await emails
		?.twoStepChanged({ change: "reset", changedAt: new Date(), user: target })
		.catch((error: unknown) =>
			log.error("two-step reset mail failed", { error: errorMessage(error) })
		);
	log.info("two-step sign-in of an admin reset", {
		byUserId: byUserId ?? "server command",
		userId: target.id,
	});
}

/** The admin account to reset, by user id. */
export async function staffToReset(
	adminEmails: ReadonlySet<string>,
	callerId: string,
	userId: string
): Promise<ResetStaffInput["target"]> {
	if (userId === callerId) {
		throw conflict(
			"You cannot reset your own two-step sign-in. Use a recovery code, or ask another admin"
		);
	}
	const accounts = await staffAccounts(adminEmails);
	const row = [...accounts.values()].find(
		(account) => account._id.toString() === userId
	);
	if (!row) {
		throw notFound("Admin not found");
	}
	return { email: row.email, id: userId, name: row.name ?? "" };
}

/** The admin account of an address, for the server command. */
export async function staffByEmail(
	adminEmails: ReadonlySet<string>,
	email: string
): Promise<ResetStaffInput["target"] | null> {
	const row = (await staffAccounts(adminEmails)).get(
		email.trim().toLowerCase()
	);
	return row
		? { email: row.email, id: row._id.toString(), name: row.name ?? "" }
		: null;
}
