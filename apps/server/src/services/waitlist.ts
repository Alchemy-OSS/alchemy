import {
	WaitlistEntry,
	type WaitlistEntryFields,
} from "@alchemy/db/models/waitlist-entry.model";
import {
	type JoinWaitlistInput,
	WAITLIST_MAX_AGE_DAYS,
	WAITLIST_RETENTION_DAYS,
	type WaitlistResponse,
} from "@alchemy/shared/availability";
import { getPlan, isLocationOpen, LOCATIONS } from "@alchemy/shared/plans";
import type { Types } from "mongoose";

import { ApiHttpError } from "../lib/errors";

const DAY_MS = 86_400_000;
/** Entries listed by `GET /api/admin/waitlist` (newest first). */
export const WAITLIST_LIST_LIMIT = 500;

const waitlistInvalid = (message: string) =>
	new ApiHttpError(400, "waitlist_invalid", message);

/**
 * v5 B3: check that a waitlist request makes sense: the location is one
 * of the open regions and the sold-out plan exists there. Closed regions
 * have no waitlist (they are not offered at all). A "signups_paused" entry
 * (the sign-up page while `SIGNUPS_PAUSED` is on) names a region, no plan.
 */
export function validateWaitlistInput(input: JoinWaitlistInput): void {
	if (!isLocationOpen(input.location)) {
		throw waitlistInvalid("Pick one of the regions on the deploy page");
	}
	if (input.reason === "signups_paused") {
		if (input.planId) {
			throw waitlistInvalid("A sign-up waitlist entry names no plan");
		}
		return;
	}
	const plan = input.planId ? getPlan(input.planId) : undefined;
	if (!plan) {
		throw waitlistInvalid("Pick the sold-out plan to be told about");
	}
	if (!plan.locations.includes(input.location)) {
		throw waitlistInvalid(
			`${plan.name} is not offered in ${LOCATIONS[input.location].city}`
		);
	}
}

/**
 * Store (or refresh) an entry: one per email × location × plan (a region
 * entry has no plan). Joining again clears `notifiedAt`, so the person is
 * told again next time.
 */
export async function joinWaitlist(input: JoinWaitlistInput): Promise<void> {
	const planId = input.planId ?? null;
	await WaitlistEntry.updateOne(
		{ email: input.email, location: input.location, planId },
		{
			$set: {
				gameId: input.gameId ?? null,
				notifiedAt: null,
				reason: input.reason,
			},
			$setOnInsert: { email: input.email, location: input.location, planId },
		},
		{ upsert: true }
	).exec();
}

/** `GET /api/admin/waitlist`: newest entries plus counts per location × plan. */
export async function waitlistOverview(): Promise<WaitlistResponse> {
	const [entries, counts] = await Promise.all([
		WaitlistEntry.find({})
			.sort({ createdAt: -1 })
			.limit(WAITLIST_LIST_LIMIT)
			.lean<(WaitlistEntryFields & { _id: Types.ObjectId })[]>()
			.exec(),
		WaitlistEntry.aggregate<{
			_id: {
				location: WaitlistEntryFields["location"];
				planId: WaitlistEntryFields["planId"];
			};
			count: number;
		}>([
			{ $match: { notifiedAt: null } },
			{
				$group: {
					_id: { location: "$location", planId: "$planId" },
					count: { $sum: 1 },
				},
			},
			{ $sort: { count: -1 } },
		]).exec(),
	]);
	return {
		counts: counts.map((row) => ({
			count: row.count,
			location: row._id.location,
			planId: row._id.planId ?? null,
		})),
		entries: entries.map((entry) => ({
			createdAt: new Date(entry.createdAt).toISOString(),
			email: entry.email,
			gameId: entry.gameId ?? null,
			id: entry._id.toString(),
			location: entry.location,
			notifiedAt: entry.notifiedAt
				? new Date(entry.notifiedAt).toISOString()
				: null,
			planId: entry.planId ?? null,
			reason: entry.reason,
		})),
	};
}

/**
 * Retention: delete entries notified more than `WAITLIST_RETENTION_DAYS`
 * ago, and unnotified entries not renewed for `WAITLIST_MAX_AGE_DAYS`.
 */
export async function purgeNotifiedWaitlist(now = new Date()): Promise<number> {
	const result = await WaitlistEntry.deleteMany({
		$or: [
			{
				notifiedAt: {
					$lte: new Date(now.getTime() - WAITLIST_RETENTION_DAYS * DAY_MS),
				},
			},
			{
				notifiedAt: null,
				updatedAt: {
					$lte: new Date(now.getTime() - WAITLIST_MAX_AGE_DAYS * DAY_MS),
				},
			},
		],
	}).exec();
	return result.deletedCount;
}

/** Erasure on request (`DELETE /api/admin/waitlist?email=`): every entry of the email. */
export async function eraseWaitlistEmail(email: string): Promise<number> {
	const normalized = email.trim().toLowerCase();
	if (normalized.length === 0) {
		return 0;
	}
	const result = await WaitlistEntry.deleteMany({ email: normalized }).exec();
	return result.deletedCount;
}
