import { toScheduleDto } from "@alchemy/db/dto";
import { toObjectId } from "@alchemy/db/ids";
import type { GameServerFields } from "@alchemy/db/models/game-server.model";
import { Schedule, type ScheduleDoc } from "@alchemy/db/models/schedule.model";
import type { ServerMemberFields } from "@alchemy/db/models/server-member.model";
import { hasPermission, type ServerAccess } from "@alchemy/shared/permissions";
import {
	requiredStepPermissions,
	type ScheduleStep,
} from "@alchemy/shared/schedules";

import type { ServerBus } from "../realtime/bus";
import { unlocked } from "../scheduler/claims";
import { accessForUser, findMembership } from "./access";
import { logActivity } from "./activity";
import { stepsChanged } from "./schedule-chain";
import { findUsers } from "./users";

/**
 * Whether `access` (the creator's current access; null when they lost all
 * access) still covers every permission the steps exercise (v3 H6).
 */
export function creatorMayRun(
	access: ServerAccess | null,
	steps: readonly ScheduleStep[]
): boolean {
	if (!access) {
		return false;
	}
	return requiredStepPermissions(steps).every((permission) =>
		hasPermission(access, permission)
	);
}

/** Current access of a schedule's creator on its server. */
export async function creatorAccess(
	server: Pick<GameServerFields, "status" | "userId"> & {
		_id: { toString: () => string };
	},
	creatorId: string
): Promise<ServerAccess | null> {
	if (server.userId === creatorId) {
		return accessForUser(server, null, creatorId);
	}
	const membership: ServerMemberFields | null = await findMembership(
		server._id.toString(),
		creatorId
	);
	return accessForUser(server, membership, creatorId);
}

/**
 * Whether an edit makes the editor the schedule's creator, so its runs use
 * their permissions: they changed the steps, or (v3 H6) they re-arm a
 * schedule whose creator lost the permissions.
 */
export async function editorTakesOver(
	server: Parameters<typeof creatorAccess>[0],
	schedule: { steps: readonly ScheduleStep[]; userId: string },
	edit: { enabled: boolean; steps: readonly ScheduleStep[]; userId: string }
): Promise<boolean> {
	if (schedule.userId === edit.userId) {
		return false;
	}
	if (stepsChanged(schedule.steps, edit.steps)) {
		return true;
	}
	return (
		edit.enabled &&
		!creatorMayRun(await creatorAccess(server, schedule.userId), edit.steps)
	);
}

/** Publish schedule frames with the creator resolved. */
export async function publishSchedules(
	bus: Pick<ServerBus, "publish">,
	schedules: readonly ScheduleDoc[]
): Promise<void> {
	if (schedules.length === 0) {
		return;
	}
	const users = await findUsers(schedules.map((s) => s.userId));
	for (const schedule of schedules) {
		bus.publish(schedule.serverId.toString(), {
			schedule: toScheduleDto(schedule, users.get(schedule.userId) ?? null),
			type: "schedule",
		});
	}
}

/**
 * A member was removed or their permissions shrank (v3 H6): disable every
 * enabled schedule they created whose steps they may no longer run, then
 * log `schedules.disabled_on_revoke`. `access` is the member's new access
 * (null when removed). A run in progress ends itself at its next check and
 * then records the reason. Returns the disabled schedules.
 */
export async function disableSchedulesOnRevoke(
	deps: { bus: Pick<ServerBus, "publish"> },
	input: {
		access: ServerAccess | null;
		actorId: string;
		serverId: string;
		userId: string;
	}
): Promise<ScheduleDoc[]> {
	const candidates = await Schedule.find({
		enabled: true,
		serverId: toObjectId(input.serverId),
		userId: input.userId,
	}).exec();
	const disabled: ScheduleDoc[] = [];
	const now = new Date();
	// The same skipped run the scheduler records when it detects this at run
	// time, so the panel explains why the schedule is off.
	const lastRun = {
		finishedAt: now,
		log: "Disabled: the creator no longer has the permissions this schedule needs",
		reason: "creator_lost_permission",
		startedAt: now,
		status: "skipped",
		trigger: "schedule",
	};
	for (const schedule of candidates) {
		if (creatorMayRun(input.access, schedule.steps)) {
			continue;
		}
		const off = { enabled: false, nextRunAt: null };
		const idle = await Schedule.findOneAndUpdate(
			{ _id: schedule._id, enabled: true, ...unlocked(now) },
			{ $set: { ...off, lastRun } },
			{ returnDocument: "after" }
		).exec();
		const updated =
			idle ??
			(await Schedule.findOneAndUpdate(
				{ _id: schedule._id, enabled: true },
				{ $set: off },
				{ returnDocument: "after" }
			).exec());
		if (updated) {
			disabled.push(updated);
		}
	}
	if (disabled.length === 0) {
		return disabled;
	}
	await publishSchedules(deps.bus, disabled);
	await logActivity({
		message: `Disabled ${disabled.length} schedule${disabled.length === 1 ? "" : "s"} created by a member who lost the permissions to run ${disabled.length === 1 ? "it" : "them"}`,
		metadata: {
			creatorId: input.userId,
			reason: "creator_lost_permission",
			scheduleIds: disabled.map((s) => s._id.toString()),
			scheduleNames: disabled.map((s) => s.name),
		},
		serverId: input.serverId,
		type: "schedules.disabled_on_revoke",
		userId: input.actorId,
	});
	return disabled;
}
