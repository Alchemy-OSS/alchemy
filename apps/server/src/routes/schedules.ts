import { toScheduleDto } from "@alchemy/db/dto";
import { isObjectIdString, toObjectId } from "@alchemy/db/ids";
import { Schedule, type ScheduleDoc } from "@alchemy/db/models/schedule.model";
import type { ServerAccess } from "@alchemy/shared/permissions";
import {
	CreateScheduleInputSchema,
	MAX_SCHEDULES_PER_SERVER,
	requiredStepPermissions,
	type ScheduleStep,
	UpdateScheduleInputSchema,
} from "@alchemy/shared/schedules";
import { Effect } from "effect";
import { Hono } from "hono";

import {
	attempt,
	attemptSync,
	Conflict,
	Forbidden,
	NotFound,
} from "../effect/errors";
import {
	CurrentServer,
	CurrentUser,
	effectRoutes,
	HonoContext,
	jsonBody,
	routeParam,
} from "../effect/hono";
import { AgentTunnel, Deps } from "../effect/services";
import { badRequest, notFound } from "../lib/errors";
import {
	NO_CONSOLE_INPUT_MESSAGE,
	takesConsoleCommands,
} from "../lib/game-rules";
import { triggerNextRun, validateCron } from "../scheduler/cron";
import { assertPermission } from "../services/access";
import { logActivity } from "../services/activity";
import { editorTakesOver, publishSchedules } from "../services/schedule-access";
import {
	assertMayStartFollowers,
	startChanged,
	timingChanged,
} from "../services/schedule-chain";
import { assertTriggerOnSave } from "../services/schedule-save-checks";
import { requireUser } from "../services/session";
import { findUser, findUsers } from "../services/users";
import type { AppDeps, AppEnv } from "../types";

/** Next fire time for a stored/edited schedule (null while disabled). */
export function computeNextRunAt(
	schedule: {
		cron: string;
		enabled: boolean;
		timezone: string;
		trigger?: unknown;
	},
	now = new Date()
): Date | null {
	return schedule.enabled ? triggerNextRun(schedule, now) : null;
}

function assertValidCron(cron: string, timezone: string): void {
	const problem = validateCron(cron, timezone);
	if (problem) {
		throw badRequest(problem, [{ message: problem, path: "cron" }]);
	}
}

/** The panel sends both on every save: only a real change is checked. */
function assertCronOnSave(
	stored: { cron: string; timezone: string },
	next: { cron: string; timezone: string }
): void {
	if (next.cron !== stored.cron || next.timezone !== stored.timezone) {
		assertValidCron(next.cron, next.timezone);
	}
}

/** 403 unless `access` holds every permission the steps exercise. */
export function assertStepPermissions(
	access: ServerAccess,
	steps: readonly ScheduleStep[]
): void {
	for (const permission of requiredStepPermissions(steps)) {
		assertPermission(access, permission);
	}
}

/** DTO with the creator resolved (v3 H6). */
const dto = (doc: ScheduleDoc) =>
	attempt(async () => toScheduleDto(doc, await findUser(doc.userId)));

async function loadSchedule(serverId: string, scheduleId: string) {
	if (!isObjectIdString(scheduleId)) {
		throw notFound("Schedule not found");
	}
	const schedule = await Schedule.findOne({
		_id: scheduleId,
		serverId: toObjectId(serverId),
	}).exec();
	if (!schedule) {
		throw notFound("Schedule not found");
	}
	return schedule;
}

/** The `:scheduleId` schedule of the current server (404 otherwise). */
const currentSchedule = Effect.gen(function* () {
	const { serverId } = yield* CurrentServer;
	const scheduleId = yield* routeParam("scheduleId");
	return yield* attempt(() => loadSchedule(serverId, scheduleId));
});

/** Publish a stored/edited schedule on the server bus. */
const publish = (doc: ScheduleDoc) =>
	Effect.flatMap(AgentTunnel, ({ bus }) =>
		attempt(() => publishSchedules(bus, [doc]))
	);

/**
 * More games: a schedule of a game that reads no stdin cannot have a
 * console command step (400).
 */
export function assertStepsFitGame(
	gameId: string,
	steps: readonly { type: string }[]
): void {
	if (
		!takesConsoleCommands(gameId) &&
		steps.some((step) => step.type === "command")
	) {
		throw badRequest(
			`${NO_CONSOLE_INPUT_MESSAGE}, so a schedule cannot run one. Remove the command step.`
		);
	}
}

/**
 * F2: scheduled tasks CRUD + run now. Permission `schedules`, plus the
 * permissions of the steps on create / update / run now. As Effects.
 */
export function createScheduleRoutes(deps: AppDeps) {
	const app = new Hono<AppEnv>();
	const routes = effectRoutes(deps);
	app.use("*", requireUser(deps));

	app.get(
		"/:id/schedules",
		routes.server(
			"schedules",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const { serverId } = yield* CurrentServer;
				const schedules = yield* attempt(() =>
					Schedule.find({ serverId: toObjectId(serverId) })
						.sort({ createdAt: 1 })
						.exec()
				);
				const creators = yield* attempt(() =>
					findUsers(schedules.map((s) => s.userId))
				);
				return c.json({
					schedules: schedules.map((s) =>
						toScheduleDto(s, creators.get(s.userId) ?? null)
					),
				});
			})
		)
	);

	app.post(
		"/:id/schedules",
		routes.server(
			"schedules",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const user = yield* CurrentUser;
				const { access, server, serverId } = yield* CurrentServer;
				if (server.desiredState === "deleted") {
					return yield* new Conflict({
						code: "invalid_state",
						message: "This server is being deleted",
					});
				}
				const input = yield* jsonBody(CreateScheduleInputSchema);
				yield* attemptSync(() => assertStepPermissions(access, input.steps));
				yield* attemptSync(() =>
					assertStepsFitGame(server.gameId, input.steps)
				);
				yield* attemptSync(() => assertValidCron(input.cron, input.timezone));
				yield* attempt(() =>
					assertTriggerOnSave({ ...input, input, serverId, stored: null })
				);
				const count = yield* attempt(() =>
					Schedule.countDocuments({
						serverId: toObjectId(serverId),
					}).exec()
				);
				if (count >= MAX_SCHEDULES_PER_SERVER) {
					return yield* new Forbidden({
						message: `A server can have at most ${MAX_SCHEDULES_PER_SERVER} schedules`,
					});
				}
				const schedule = yield* attempt(() =>
					Schedule.create({
						...input,
						nextRunAt: computeNextRunAt(input),
						serverId: toObjectId(serverId),
						userId: user.id,
					})
				);
				yield* publish(schedule);
				yield* attempt(() =>
					logActivity({
						message: `Schedule "${schedule.name}" created`,
						metadata: { scheduleId: schedule._id.toString() },
						serverId,
						type: "schedule.created",
						userId: user.id,
					})
				);
				return c.json(yield* dto(schedule), 201);
			})
		)
	);

	app.patch(
		"/:id/schedules/:scheduleId",
		routes.server(
			"schedules",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const user = yield* CurrentUser;
				const { access, server, serverId } = yield* CurrentServer;
				const schedule = yield* currentSchedule;
				const input = yield* jsonBody(UpdateScheduleInputSchema);
				// Stored steps count too: re-enabling or re-timing a schedule re-arms
				// steps someone else may have written.
				const steps = input.steps ?? schedule.steps;
				yield* attemptSync(() => assertStepPermissions(access, steps));
				if (input.steps) {
					yield* attemptSync(() => assertStepsFitGame(server.gameId, steps));
				}
				const next = {
					cron: input.cron ?? schedule.cron,
					enabled: input.enabled ?? schedule.enabled,
					steps,
					timezone: input.timezone ?? schedule.timezone,
					trigger: input.trigger ?? schedule.trigger,
				};
				yield* attemptSync(() => assertCronOnSave(schedule, next));
				yield* attempt(() =>
					assertTriggerOnSave({
						...next,
						input,
						name: input.name ?? schedule.name,
						serverId,
						stored: schedule,
					})
				);
				if (next.enabled && startChanged(schedule, next)) {
					yield* attempt(() =>
						assertMayStartFollowers(access, {
							scheduleId: schedule._id.toString(),
							serverId,
						})
					);
				}
				const set: Record<string, unknown> = {
					...Object.fromEntries(
						Object.entries(input).filter(([, value]) => value !== undefined)
					),
				};
				if (timingChanged(schedule, next)) {
					set.nextRunAt = computeNextRunAt(next);
				}
				// Switched on again: why the control plane paused it is over.
				if (next.enabled && !schedule.enabled && schedule.lastRun?.reason) {
					set["lastRun.reason"] = null;
				}
				// The editor holds the permissions of the steps (checked above).
				const takesOver = yield* attempt(() =>
					editorTakesOver(server, schedule, { ...next, userId: user.id })
				);
				if (takesOver) {
					set.userId = user.id;
				}
				const updated = yield* attempt(() =>
					Schedule.findOneAndUpdate(
						{ _id: schedule._id },
						{ $set: set },
						{ returnDocument: "after" }
					).exec()
				);
				if (!updated) {
					return yield* new NotFound({ message: "Schedule not found" });
				}
				yield* publish(updated);
				yield* attempt(() =>
					logActivity({
						message: `Schedule "${updated.name}" updated`,
						metadata: {
							changed: Object.keys(input),
							scheduleId: updated._id.toString(),
						},
						serverId,
						type: "schedule.updated",
						userId: user.id,
					})
				);
				return c.json(yield* dto(updated));
			})
		)
	);

	app.delete(
		"/:id/schedules/:scheduleId",
		routes.server(
			"schedules",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const user = yield* CurrentUser;
				const { serverId } = yield* CurrentServer;
				const schedule = yield* currentSchedule;
				const now = new Date();
				const deleted = yield* attempt(() =>
					Schedule.findOneAndDelete({
						_id: schedule._id,
						$or: [{ lockedUntil: null }, { lockedUntil: { $lt: now } }],
					}).exec()
				);
				if (!deleted) {
					return yield* new Conflict({
						code: "busy",
						message:
							"This schedule is running; delete it once the run finished",
					});
				}
				yield* attempt(() =>
					logActivity({
						message: `Schedule "${deleted.name}" deleted`,
						metadata: { scheduleId: deleted._id.toString() },
						serverId,
						type: "schedule.deleted",
						userId: user.id,
					})
				);
				return c.json({ ok: true });
			})
		)
	);

	app.post(
		"/:id/schedules/:scheduleId/run",
		routes.server(
			"schedules",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const user = yield* CurrentUser;
				const { access, serverId } = yield* CurrentServer;
				const { scheduler } = yield* Deps;
				const schedule = yield* currentSchedule;
				yield* attemptSync(() => assertStepPermissions(access, schedule.steps));
				yield* attempt(() =>
					assertMayStartFollowers(access, {
						scheduleId: schedule._id.toString(),
						serverId,
					})
				);
				const running = yield* attempt(() =>
					scheduler.runNow(schedule._id.toString(), user.id)
				);
				return c.json(yield* dto(running));
			})
		)
	);

	return app;
}
