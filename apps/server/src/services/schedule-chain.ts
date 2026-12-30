import { isDeepStrictEqual } from "node:util";

import { toObjectId } from "@alchemy/db/ids";
import { Schedule } from "@alchemy/db/models/schedule.model";
import type { ServerAccess } from "@alchemy/shared/permissions";
import { parseStoredTrigger } from "@alchemy/shared/schedule-triggers";
import {
	MAX_AFTER_CHAIN_DEPTH,
	requiredStepPermissions,
	type ScheduleStep,
	ScheduleStepSchema,
} from "@alchemy/shared/schedules";

import { forbidden } from "../lib/errors";
import { missingPermissionMessage, satisfies } from "./access";

interface ChainSchedule {
	enabled: boolean;
	id: string;
	name: string;
	steps: readonly ScheduleStep[];
	trigger?: unknown;
}

/** What decides when a schedule runs. */
interface ScheduleTiming {
	cron: string;
	enabled: boolean;
	timezone: string;
	trigger?: unknown;
}

/** What decides when a schedule runs and what it does. */
interface ScheduleStart extends ScheduleTiming {
	steps: readonly ScheduleStep[];
}

function sameTrigger(a: unknown, b: unknown): boolean {
	return isDeepStrictEqual(parseStoredTrigger(a), parseStoredTrigger(b));
}

/**
 * Whether an edit really changes the steps: the panel sends them on every
 * save. Both sides are parsed, so a default added later is no change.
 */
export function stepsChanged(
	stored: readonly unknown[],
	next: readonly ScheduleStep[]
): boolean {
	const before = ScheduleStepSchema.array().safeParse(stored);
	const after = ScheduleStepSchema.array().safeParse(next);
	if (before.success && after.success) {
		return !isDeepStrictEqual(before.data, after.data);
	}
	return !isDeepStrictEqual([...stored], [...next]);
}

/**
 * Whether an edit changes when the schedule runs. Only then is its next run
 * planned again: a run that is due and not started yet must stay.
 */
export function timingChanged(
	stored: ScheduleTiming,
	next: ScheduleTiming
): boolean {
	return (
		stored.enabled !== next.enabled ||
		stored.cron !== next.cron ||
		stored.timezone !== next.timezone ||
		!sameTrigger(stored.trigger, next.trigger)
	);
}

/** Whether an edit changes when the schedule runs, or what it does. */
export function startChanged(
	stored: ScheduleStart,
	next: ScheduleStart
): boolean {
	return timingChanged(stored, next) || stepsChanged(stored.steps, next.steps);
}

/** Whether a save has to check that the date of a "once" schedule is ahead. */
export function onceCheckNeeded(
	stored: { enabled?: boolean; timezone?: string; trigger?: unknown } | null,
	next: { timezone: string; trigger: unknown }
): boolean {
	return (
		stored?.enabled !== true ||
		stored.timezone !== next.timezone ||
		!sameTrigger(stored.trigger, next.trigger)
	);
}

/**
 * Whether a save has to check the "after" links. A schedule whose link is
 * broken (the other one was deleted) can still be renamed or switched off.
 */
export function chainCheckNeeded(
	stored: { enabled?: boolean; trigger?: unknown } | null,
	next: { enabled: boolean; trigger: unknown }
): boolean {
	if (!stored) {
		return true;
	}
	const wasOn = stored.enabled === true;
	if (wasOn && !next.enabled) {
		return false;
	}
	const switchedOn = next.enabled && !wasOn;
	return switchedOn || !sameTrigger(stored.trigger, next.trigger);
}

/** Enabled schedules a run of `id` can start through "after" links. */
export function followersOf<T extends Omit<ChainSchedule, "name" | "steps">>(
	schedules: readonly T[],
	id: string
): T[] {
	const seen = new Set<string>([id]);
	const followers: T[] = [];
	let level = new Set<string>([id]);
	for (let depth = 0; depth < MAX_AFTER_CHAIN_DEPTH; depth += 1) {
		const reached = new Set<string>();
		for (const schedule of schedules) {
			const trigger = parseStoredTrigger(schedule.trigger);
			if (
				schedule.enabled &&
				trigger?.kind === "after" &&
				level.has(trigger.scheduleId) &&
				!seen.has(schedule.id)
			) {
				seen.add(schedule.id);
				reached.add(schedule.id);
				followers.push(schedule);
			}
		}
		level = reached;
	}
	return followers;
}

/** 403 when a follower needs a permission `access` does not have. */
export function assertFollowerPermissions(
	access: ServerAccess,
	followers: readonly Pick<ChainSchedule, "name" | "steps">[]
): void {
	for (const follower of followers) {
		const missing = requiredStepPermissions(follower.steps).find(
			(permission) => !satisfies(access, permission)
		);
		if (missing) {
			throw forbidden(
				`This also starts the schedule "${follower.name}", which runs after it. ${missingPermissionMessage(missing)}`
			);
		}
	}
}

/**
 * Whoever starts or re-times a schedule also starts the ones that run after
 * it, so they need the permissions of those steps too.
 */
export async function assertMayStartFollowers(
	access: ServerAccess,
	target: { scheduleId: string; serverId: string }
): Promise<void> {
	if (access.role === "owner") {
		return;
	}
	const docs = await Schedule.find({
		enabled: true,
		serverId: toObjectId(target.serverId),
	})
		.select({ enabled: 1, name: 1, steps: 1, trigger: 1 })
		.lean()
		.exec();
	const schedules = docs.map((doc) => ({
		enabled: doc.enabled,
		id: doc._id.toString(),
		name: doc.name,
		steps: doc.steps,
		trigger: doc.trigger,
	}));
	assertFollowerPermissions(access, followersOf(schedules, target.scheduleId));
}
