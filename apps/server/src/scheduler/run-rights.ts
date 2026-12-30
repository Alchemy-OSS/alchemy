import { GameServer } from "@alchemy/db/models/game-server.model";
import { Schedule, type ScheduleDoc } from "@alchemy/db/models/schedule.model";
import type { ScheduleStep } from "@alchemy/shared/schedules";

import type { ServerBus } from "../realtime/bus";
import { logActivity } from "../services/activity";
import {
	creatorAccess,
	creatorMayRun,
	publishSchedules,
} from "../services/schedule-access";
import { findUser } from "../services/users";
import { appendLog } from "./steps";

/**
 * v3 H6: whether `userId` (the creator, or whoever pressed "Run now") holds
 * every permission the steps need right now.
 */
export async function mayRun(
	serverId: string,
	userId: string,
	steps: readonly ScheduleStep[]
): Promise<boolean> {
	const server = await GameServer.findById(serverId)
		.select({ status: 1, userId: 1 })
		.lean()
		.exec();
	// A missing server is reported by the steps ("Server no longer exists").
	if (!server) {
		return true;
	}
	return creatorMayRun(await creatorAccess(server, userId), steps);
}

/**
 * End a run whose user lost the permissions: skipped, with the lock
 * released. A run with the creator's rights also switches the schedule off
 * (reason `creator_lost_permission`), unless somebody else took it over
 * meanwhile. A "Run now" only ends itself.
 */
export async function endWithoutRights(
	bus: Pick<ServerBus, "publish">,
	run: {
		/** Some steps already ran. */
		begun: boolean;
		instanceId: string;
		log: string;
		manual: boolean;
		runAs: string;
		schedule: Pick<ScheduleDoc, "_id" | "name" | "serverId">;
	}
): Promise<void> {
	const { manual, runAs, schedule } = run;
	const user = await findUser(runAs);
	const who = user?.name ?? (manual ? "the user" : "the creator");
	const verb = run.begun ? "Stopped" : "Skipped";
	const end = (disable: boolean) =>
		Schedule.findOneAndUpdate(
			{
				_id: schedule._id,
				lockedBy: run.instanceId,
				...(disable ? { userId: runAs } : {}),
			},
			{
				$set: {
					"lastRun.finishedAt": new Date(),
					"lastRun.log": appendLog(
						run.log,
						`${verb}${disable ? " and disabled" : ""}: ${who} no longer has the permissions this schedule needs`
					),
					"lastRun.status": "skipped",
					lockedBy: null,
					lockedUntil: null,
					...(manual ? {} : { "lastRun.reason": "creator_lost_permission" }),
					...(disable ? { enabled: false, nextRunAt: null } : {}),
				},
			},
			{ returnDocument: "after" }
		).exec();
	const disabled = manual ? null : await end(true);
	const ended = disabled ?? (await end(false));
	if (!ended) {
		return;
	}
	await publishSchedules(bus, [ended]);
	await logActivity({
		message: disabled
			? `Schedule "${schedule.name}" disabled: its creator lost the permissions to run it`
			: `Schedule "${schedule.name}" ${verb.toLowerCase()}: ${who} lost the permissions to run it`,
		metadata: {
			createdBy: ended.userId,
			reason: "creator_lost_permission",
			scheduleId: schedule._id.toString(),
			status: "skipped",
			...(manual ? { triggeredBy: runAs } : {}),
		},
		serverId: schedule.serverId.toString(),
		type: disabled ? "schedule.disabled" : "schedule.run",
		userId: null,
	});
}
