import { isObjectIdString, toObjectId } from "@alchemy/db/ids";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { ServerInvite } from "@alchemy/db/models/server-invite.model";
import { DELETED_USER_NAME } from "@alchemy/shared/account-deletion";
import mongoose, { type Types } from "mongoose";

/**
 * How the purge of an account (`./account-purge`) finds the person's email
 * address in text: activity messages and Better Auth's verification rows.
 */

const SFTP_LOGIN_MESSAGE = "SFTP login";
const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g;
/** An address in the messages of `routes/members.ts` and `routes/invites.ts`. */
const ADDRESS_IN_MESSAGE = /[^\s@]+@[^\s@]+/g;

/**
 * No character of a longer name in front ("joann@", "x.ann@"), and no longer
 * domain behind ("example.com.sg", "example.com-x"). A full stop that ends
 * the sentence is not part of the address.
 */
const ADDRESS_START = /(?<![\p{L}\p{N}!#$%&'*+/=?^_`{|}~.-])/u.source;
const ADDRESS_END = /(?!(?:-*|\.)[\p{L}\p{N}])/u.source;

/**
 * What Better Auth's email-otp plugin puts before the address; "-" is legal
 * in an address, so these are cut off by name. Alchemy's own identifiers
 * hold a token or a user id, and ones like "email-verification:ann@…" need
 * no help.
 */
const OTP_PREFIX = /^(?:sign-in|email-verification|forget-password)-otp-/;

function escapeRegExp(text: string): string {
	return text.replace(REGEX_SPECIAL, "\\$&");
}

function addressPattern(email: string, flags: string): RegExp {
	return new RegExp(
		`${ADDRESS_START}${escapeRegExp(email)}${ADDRESS_END}`,
		flags
	);
}

/** `text` with the addresses replaced; one that only contains them stays. */
export function redactAddresses(
	text: string,
	addresses: Iterable<string>
): string {
	let redacted = text;
	for (const address of addresses) {
		redacted = redacted.replace(
			addressPattern(address, "giu"),
			DELETED_USER_NAME
		);
	}
	return redacted;
}

/** Whether a verification identifier is for exactly this address. */
export function identifierNamesEmail(
	identifier: string,
	email: string
): boolean {
	return addressPattern(email, "iu").test(identifier.replace(OTP_PREFIX, ""));
}

/** Delete the person's Better Auth verification rows. */
export async function deleteVerifications(
	userId: string,
	email: string
): Promise<void> {
	const verifications = mongoose.connection.collection<{
		identifier?: string;
		value?: string;
	}>("verification");
	const rows = await verifications
		.find(
			{
				$or: [
					{ identifier: { $options: "i", $regex: escapeRegExp(email) } },
					{ value: userId },
				],
			},
			{ projection: { identifier: 1, value: 1 } }
		)
		.toArray();
	const own = rows.filter(
		(row) =>
			row.value === userId || identifierNamesEmail(row.identifier ?? "", email)
	);
	await verifications.deleteMany({ _id: { $in: own.map((row) => row._id) } });
}

/** The addresses among `addresses` that another account has now. */
async function usedByOthers(
	userId: string,
	addresses: string[]
): Promise<Set<string>> {
	const rows = await mongoose.connection
		.collection<{ _id: Types.ObjectId; email?: string }>("user")
		.find(
			{
				email: { $in: addresses },
				...(isObjectIdString(userId)
					? { _id: { $ne: toObjectId(userId) } }
					: {}),
			},
			{ projection: { email: 1 } }
		)
		.toArray();
	return new Set(rows.map((row) => row.email ?? ""));
}

/**
 * The entries that name the person as a member or as the one invited. An
 * invite is accepted with the address it was sent to, so the addresses in
 * these are the person's own, also one from before an email change (#219).
 */
async function entriesAboutPerson(userId: string) {
	const invites = await ServerInvite.find({ acceptedBy: userId })
		.select({ email: 1 })
		.lean()
		.exec();
	const asMember = await ActivityLog.find({
		$or: [
			{ type: { $in: ["members.accepted", "members.left"] }, userId },
			{ "metadata.memberUserId": userId },
		],
	})
		.select({ message: 1, metadata: 1 })
		.lean()
		.exec();
	const inviteIds = new Set([
		...invites.map((invite) => invite._id.toString()),
		...asMember
			.map((entry) => entry.metadata?.inviteId)
			.filter((id): id is string => typeof id === "string"),
	]);
	const asInvited =
		inviteIds.size > 0
			? await ActivityLog.find({
					"metadata.inviteId": { $in: [...inviteIds] },
				})
					.select({ message: 1 })
					.lean()
					.exec()
			: [];
	const entries = [...asMember, ...asInvited].map(({ _id, message }) => ({
		_id,
		message,
	}));
	return {
		addresses: [
			...invites.map((invite) => invite.email),
			...entries.flatMap(
				(entry): string[] => entry.message.match(ADDRESS_IN_MESSAGE) ?? []
			),
		].map((address) => address.toLowerCase()),
		entries,
	};
}

/**
 * Replace the person's addresses in activity messages. An earlier address
 * that another account has by now is left alone in the entries that are not
 * known to be about this person.
 */
async function redactMessages(
	userId: string,
	email: string | null
): Promise<void> {
	const about = await entriesAboutPerson(userId);
	const current = email?.trim().toLowerCase();
	const addresses = new Set([
		...(current ? [current] : []),
		...about.addresses,
	]);
	if (addresses.size === 0) {
		return;
	}
	const taken = await usedByOthers(userId, [...addresses]);
	const free = [...addresses].filter(
		(address) => address === current || !taken.has(address)
	);
	const naming =
		free.length > 0
			? await ActivityLog.find({
					$or: free.map((address) => ({
						message: { $options: "i", $regex: escapeRegExp(address) },
					})),
				})
					.select({ message: 1 })
					.lean()
					.exec()
			: [];
	const changed = new Map<string, { _id: Types.ObjectId; message: string }>();
	const redact = (
		entries: readonly { _id: Types.ObjectId; message: string }[],
		known: Iterable<string>
	) => {
		for (const { _id, message } of entries) {
			const redacted = redactAddresses(message, known);
			if (redacted !== message) {
				changed.set(_id.toString(), { _id, message: redacted });
			}
		}
	};
	redact(naming, free);
	// Last: these lose every address, also one that is not free.
	redact(about.entries, addresses);
	if (changed.size === 0) {
		return;
	}
	await ActivityLog.bulkWrite(
		[...changed.values()].map(({ _id, message }) => ({
			updateOne: { filter: { _id }, update: { $set: { message } } },
		}))
	);
}

/**
 * Take the person out of the activity entries, which other members keep:
 * no email address (also not an earlier one), IP address, browser or user
 * id, and {@link DELETED_USER_NAME} as the actor. Runs before the invites go
 * and clears the ids last: both tell which entries are about the person.
 */
export async function anonymizeActivity(
	userId: string,
	email: string | null
): Promise<void> {
	await redactMessages(userId, email);
	await ActivityLog.updateMany(
		{ type: "sftp.login", userId },
		{
			// Older entries have the address in the message and the metadata.
			$set: { message: SFTP_LOGIN_MESSAGE },
			$unset: { "metadata.remoteIp": "" },
		}
	).exec();
	await ActivityLog.updateMany(
		{ "metadata.memberUserId": userId },
		{ $unset: { "metadata.memberUserId": "" } }
	).exec();
	await ActivityLog.updateMany(
		{ userId },
		{
			$set: {
				actorType: "system",
				keyId: null,
				"metadata.actorName": DELETED_USER_NAME,
				userId: null,
			},
			$unset: { ip: "", userAgent: "" },
		}
	).exec();
}
