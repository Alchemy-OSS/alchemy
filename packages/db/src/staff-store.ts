import { createHash, randomInt } from "node:crypto";
import {
	STAFF_ACTION_CONFIRM_MINUTES,
	STAFF_CONFIRM_MINUTES,
	STAFF_NOTICE_DAYS,
	STAFF_RECOVERY_CODE_COUNT,
	STEP_UP_ATTEMPTS,
	type StaffMethods,
} from "@alchemy/shared/staff-sign-in";
import mongoose, { type Types } from "mongoose";

import { isObjectIdString, toObjectId } from "./ids";
import {
	StaffCodes,
	StaffPolicy,
	type StaffPolicyFields,
	StaffProof,
	StaffUsedCode,
} from "./models/staff-sign-in.model";
import { WsTicket } from "./models/ws-ticket.model";

/**
 * What the admin sign-in rule (#119) stores: which sessions proved a
 * method, recovery codes, wrong tries, used codes and the start of the rule.
 * Better Auth's step-up endpoints write it, the API's admin guards read it.
 */

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** A session proves itself again after this long at the latest. */
const PROOF_TTL_MS = 30 * DAY_MS;
/** Longer than an authenticator code can still be accepted. */
const USED_CODE_TTL_MS = 5 * MINUTE_MS;
const DUPLICATE_KEY = 11_000;
const POLICY_ID = "staff-sign-in";

/** One session of one user. */
export interface StaffSession {
	sessionId: string;
	userId: string;
}

function isDuplicateKey(error: unknown): boolean {
	return (error as { code?: unknown } | null)?.code === DUPLICATE_KEY;
}

/** Better Auth's adapter stores user ids as ObjectId; match strings too. */
function idFilter(userId: string) {
	return isObjectIdString(userId)
		? { $in: [toObjectId(userId), userId] }
		: userId;
}

interface AuthRow {
	_id: Types.ObjectId | string;
	twoFactorEnabled?: boolean;
	userId?: Types.ObjectId | string;
}

function authRows(collection: "passkey" | "session" | "twoFactor" | "user") {
	return mongoose.connection.collection<AuthRow>(collection);
}

/** Which ways of proving themselves a user has set up. */
export async function staffMethods(userId: string): Promise<StaffMethods> {
	const [user, passkey] = await Promise.all([
		authRows("user").findOne(
			{ _id: idFilter(userId) },
			{ projection: { twoFactorEnabled: 1 } }
		),
		authRows("passkey").findOne(
			{ userId: idFilter(userId) },
			{ projection: { _id: 1 } }
		),
	]);
	return {
		authenticator: user?.twoFactorEnabled === true,
		passkey: passkey !== null,
	};
}

export function hasMethod(methods: StaffMethods): boolean {
	return methods.authenticator || methods.passkey;
}

// ---------------------------------------------------------------------------
// What a session has proved
// ---------------------------------------------------------------------------

/** The session signed in with, or just set up, one of the methods. */
export async function proveSession(
	{ sessionId, userId }: StaffSession,
	now = new Date()
): Promise<void> {
	await StaffProof.updateOne(
		{ _id: sessionId },
		{ $set: { expiresAt: new Date(now.getTime() + PROOF_TTL_MS), userId } },
		{ upsert: true }
	).exec();
}

/**
 * "Confirm it's you" went through: critical actions are quiet for a while,
 * and `action`, when it is an always-ask one, may run once.
 */
export async function confirmSession(
	{ sessionId, userId }: StaffSession,
	action: string | undefined,
	now = new Date()
): Promise<void> {
	await StaffProof.updateOne(
		{ _id: sessionId },
		{
			$set: {
				action: action ?? null,
				actionUntil: action
					? new Date(now.getTime() + STAFF_ACTION_CONFIRM_MINUTES * MINUTE_MS)
					: null,
				confirmedAt: now,
				expiresAt: new Date(now.getTime() + PROOF_TTL_MS),
				userId,
			},
		},
		{ upsert: true }
	).exec();
}

/**
 * The user's first method was just added in this session, or one was taken
 * away. What any other session of theirs has stored is from before that, so
 * they confirm with what the user has now.
 */
export async function keepOnlyProof({
	sessionId,
	userId,
}: StaffSession): Promise<void> {
	await StaffProof.deleteMany({ _id: { $ne: sessionId }, userId }).exec();
}

/** Whether the session proved a method, and whether it did so just now. */
export async function sessionProof(
	{ sessionId, userId }: StaffSession,
	now = new Date()
): Promise<{ proven: boolean; recent: boolean }> {
	const row = await StaffProof.findOne({
		_id: sessionId,
		expiresAt: { $gt: now },
		userId,
	})
		.lean()
		.exec();
	const confirmed = row?.confirmedAt?.getTime() ?? 0;
	return {
		proven: row !== null,
		recent: confirmed > now.getTime() - STAFF_CONFIRM_MINUTES * MINUTE_MS,
	};
}

/** Whether `action` was confirmed in this session and not used yet. */
export async function actionConfirmed(
	{ sessionId, userId }: StaffSession,
	action: string,
	now = new Date()
): Promise<boolean> {
	const row = await StaffProof.exists({
		_id: sessionId,
		action,
		actionUntil: { $gt: now },
		userId,
	}).exec();
	return row !== null;
}

/**
 * Use up the confirmation of `action`. Returns until when it counted, null
 * when there is none.
 */
export async function takeActionConfirmation(
	{ sessionId, userId }: StaffSession,
	action: string,
	now = new Date()
): Promise<Date | null> {
	const before = await StaffProof.findOneAndUpdate(
		{ _id: sessionId, action, actionUntil: { $gt: now }, userId },
		{ $set: { action: null, actionUntil: null } }
	)
		.lean()
		.exec();
	return before?.actionUntil ?? null;
}

/**
 * Undo {@link takeActionConfirmation}: the change did not happen. Counts no
 * longer than it did, and not over a newer confirmation.
 */
export async function putBackActionConfirmation(
	{ sessionId, userId }: StaffSession,
	action: string,
	actionUntil: Date
): Promise<void> {
	await StaffProof.updateOne(
		{ _id: sessionId, action: null, userId },
		{ $set: { action, actionUntil } }
	).exec();
}

// ---------------------------------------------------------------------------
// Codes
// ---------------------------------------------------------------------------

/**
 * Count one try before the code is checked, so parallel guesses cannot pass
 * the limit. Returns the seconds to wait, 0 when the try may go ahead.
 */
export async function takeAttempt(
	userId: string,
	now = new Date()
): Promise<number> {
	const { max, windowMinutes } = STEP_UP_ATTEMPTS;
	const open = { $gt: ["$windowEndsAt", now] };
	const count = () =>
		// Straight to the driver: the update reads the row's own fields.
		StaffCodes.collection.findOneAndUpdate(
			{ _id: userId as never },
			[
				{
					$set: {
						attempts: { $cond: [open, { $add: ["$attempts", 1] }, 1] },
						codeHashes: { $ifNull: ["$codeHashes", []] },
						windowEndsAt: {
							$cond: [
								open,
								"$windowEndsAt",
								new Date(now.getTime() + windowMinutes * MINUTE_MS),
							],
						},
					},
				},
			],
			{ returnDocument: "after", upsert: true }
		);
	const row = await count().catch((error: unknown) => {
		// Two first tries at once: the row exists now.
		if (isDuplicateKey(error)) {
			return count();
		}
		throw error;
	});
	const attempts = Number(row?.attempts ?? 1);
	if (attempts <= max) {
		return 0;
	}
	const endsAt = new Date(row?.windowEndsAt ?? now).getTime();
	return Math.max(1, Math.ceil((endsAt - now.getTime()) / 1000));
}

export async function clearAttempts(userId: string): Promise<void> {
	await StaffCodes.updateOne(
		{ _id: userId },
		{ $set: { attempts: 0, windowEndsAt: null } }
	).exec();
}

/** Mark an authenticator code as used; false when it already was. */
export async function claimTotpCode(
	userId: string,
	code: string,
	now = new Date()
): Promise<boolean> {
	try {
		await StaffUsedCode.create({
			_id: `${userId}:${code}`,
			expiresAt: new Date(now.getTime() + USED_CODE_TTL_MS),
		});
		return true;
	} catch (error) {
		if (isDuplicateKey(error)) {
			return false;
		}
		throw error;
	}
}

/** No 0/O, 1/I/L: people copy these by hand. */
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const CODE_GROUPS = 4;
const CODE_GROUP_LENGTH = 4;
const NOT_CODE_CHARS = /[^A-Z0-9]/g;

const OWN_CODE = new RegExp(
	`^[${CODE_ALPHABET}]{${CODE_GROUPS * CODE_GROUP_LENGTH}}$`
);
const CODE_GROUP = new RegExp(`.{${CODE_GROUP_LENGTH}}(?=.)`, "g");

/** A typed recovery code the way it was handed out; null for other codes. */
export function formatRecoveryCode(typed: string): string | null {
	const plain = typed.toUpperCase().replaceAll(NOT_CODE_CHARS, "");
	return OWN_CODE.test(plain) ? plain.replaceAll(CODE_GROUP, "$&-") : null;
}

function newRecoveryCode(): string {
	return Array.from({ length: CODE_GROUPS }, () =>
		Array.from(
			{ length: CODE_GROUP_LENGTH },
			() => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
		).join("")
	).join("-");
}

function hashRecoveryCode(userId: string, code: string): string {
	const plain = code.toUpperCase().replaceAll(NOT_CODE_CHARS, "");
	return createHash("sha256").update(`${userId}:${plain}`).digest("hex");
}

/** A new set of one-time codes; the old set stops working. */
export async function replaceRecoveryCodes(userId: string): Promise<string[]> {
	const codes = Array.from(
		{ length: STAFF_RECOVERY_CODE_COUNT },
		newRecoveryCode
	);
	await StaffCodes.updateOne(
		{ _id: userId },
		{
			$set: { codeHashes: codes.map((code) => hashRecoveryCode(userId, code)) },
		},
		{ upsert: true }
	).exec();
	return codes;
}

/** Use up one recovery code; false when it is wrong or already used. */
export async function takeRecoveryCode(
	userId: string,
	code: string
): Promise<boolean> {
	const hash = hashRecoveryCode(userId, code);
	const result = await StaffCodes.updateOne(
		{ _id: userId, codeHashes: hash },
		{ $pull: { codeHashes: hash } }
	).exec();
	return result.modifiedCount === 1;
}

/** Undo {@link takeRecoveryCode}: the code was not used after all. */
export async function putBackRecoveryCode(
	userId: string,
	code: string
): Promise<void> {
	await StaffCodes.updateOne(
		{ _id: userId },
		{ $addToSet: { codeHashes: hashRecoveryCode(userId, code) } }
	).exec();
}

export async function recoveryCodesLeft(userId: string): Promise<number> {
	const row = await StaffCodes.findById(userId).lean().exec();
	return row?.codeHashes?.length ?? 0;
}

// ---------------------------------------------------------------------------
// Start of the rule
// ---------------------------------------------------------------------------

/**
 * When the rule started and for whom. The first call writes it, with the
 * admins of that moment; later calls (and later admins) only read it.
 */
export async function staffPolicy(
	adminEmails: ReadonlySet<string>,
	now = new Date()
): Promise<StaffPolicyFields> {
	const existing = await StaffPolicy.findById(POLICY_ID).lean().exec();
	if (existing) {
		return existing;
	}
	try {
		await StaffPolicy.create({
			_id: POLICY_ID,
			noticeEmails: [...adminEmails],
			noticeSentAt: null,
			startedAt: now,
		});
	} catch (error) {
		// Another API instance started at the same moment.
		if (!isDuplicateKey(error)) {
			throw error;
		}
	}
	const row = await StaffPolicy.findById(POLICY_ID).lean().exec();
	if (!row) {
		throw new Error("The admin sign-in policy could not be stored");
	}
	return row;
}

/** True for the one caller that should mail the notice. */
export async function claimStaffNotice(now = new Date()): Promise<boolean> {
	const result = await StaffPolicy.updateOne(
		{ _id: POLICY_ID, noticeSentAt: null },
		{ $set: { noticeSentAt: now } }
	).exec();
	return result.modifiedCount === 1;
}

export function noticeEndsAt(policy: Pick<StaffPolicyFields, "startedAt">) {
	return new Date(policy.startedAt.getTime() + STAFF_NOTICE_DAYS * DAY_MS);
}

/** Until when an admin may go without a method; null when that is over. */
export function staffDeadline(
	policy: Pick<StaffPolicyFields, "noticeEmails" | "startedAt">,
	email: string,
	now = new Date()
): Date | null {
	const until = noticeEndsAt(policy);
	return policy.noticeEmails.includes(email.trim().toLowerCase()) && until > now
		? until
		: null;
}

// ---------------------------------------------------------------------------
// Reset
// ---------------------------------------------------------------------------

/** Turn off the user's API keys; returns the ids of those that were on. */
async function turnOffApiKeys(userId: string): Promise<string[]> {
	const keys = mongoose.connection.collection("apikey");
	const theirs = {
		$or: [{ referenceId: userId }, { userId }],
		enabled: { $ne: false },
	};
	const on = await keys.find(theirs, { projection: { _id: 1 } }).toArray();
	await keys.updateMany(theirs, { $set: { enabled: false } });
	return on.map((key) => String(key._id));
}

/**
 * Remove every method and code of a user, turn off their API keys and sign
 * them out everywhere. They sign in with their password, set up a method
 * again and turn the keys they still need back on. Returns the ids of the
 * keys that were on.
 */
export async function clearStaffMethods(userId: string): Promise<string[]> {
	// Sessions first: nothing signed in may outlive a half-done reset.
	await authRows("session").deleteMany({ userId: idFilter(userId) });
	const apiKeys = await turnOffApiKeys(userId);
	await WsTicket.deleteMany({ userId }).exec();
	await StaffProof.deleteMany({ userId }).exec();
	await authRows("passkey").deleteMany({ userId: idFilter(userId) });
	await authRows("twoFactor").deleteMany({ userId: idFilter(userId) });
	await StaffCodes.deleteOne({ _id: userId }).exec();
	await authRows("user").updateOne(
		{ _id: idFilter(userId) },
		{ $set: { twoFactorEnabled: false } }
	);
	// A session signed in while the rows above were still there.
	await authRows("session").deleteMany({ userId: idFilter(userId) });
	await StaffProof.deleteMany({ userId }).exec();
	return apiKeys;
}
