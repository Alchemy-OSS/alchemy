import { isAdopted } from "@alchemy/db/adopted";
import { BackupRecord } from "@alchemy/db/models/backup-record.model";
import {
	CreateBackupInputSchema,
	DeleteBackupScopeSchema,
	type OffsiteBackupSummary,
} from "@alchemy/shared/backups-offsite";
import { Effect } from "effect";
import { Hono } from "hono";
import { z } from "zod";

import { attempt, attemptSync, failureFromHttp } from "../effect/errors";
import {
	assertServerRoutes,
	CurrentServer,
	CurrentUser,
	effectRoutes,
	HonoContext,
	jsonBody,
	queryParams,
	routeParam,
} from "../effect/hono";
import { AgentTunnel, Deps } from "../effect/services";
import {
	assertBackupsAllowed,
	assertCopyChecked,
} from "../lib/adopted-backups";
import { agentOutdated, conflict, notFound } from "../lib/errors";
import { extendRequestTimeout } from "../lib/request-timeout";
import { assertRestartAllowed, startsSwitchFor } from "../lib/starts-paused";
import { logActivity } from "../services/activity";
import { startOffsiteCopy } from "../services/background-offsite-copy";
import { startRestore } from "../services/background-restore";
import { offsiteDisabled, slotsFull } from "../services/offsite-backups";
import { requireUser } from "../services/session";
import { rpcTimeoutFor } from "../tunnel/rpc";
import type { AppDeps, AppEnv } from "../types";

const BACKUP_ID = /^[\w.-]{1,128}$/;

/** A backup id from the path (404 when malformed); shared with `./backup-storage`. */
export function backupIdOf(raw: string): string {
	if (!BACKUP_ID.test(raw)) {
		throw notFound("Backup not found");
	}
	return raw;
}

function offsiteUnavailable(reason: OffsiteBackupSummary["reason"]) {
	if (reason === "agent_outdated") {
		return agentOutdated("offsite-backups");
	}
	if (reason === "plan_no_slots") {
		return conflict(
			"This plan has no offsite backup slots",
			"backup_slots_full"
		);
	}
	return offsiteDisabled();
}

const defaultName = () =>
	`Backup ${new Date().toISOString().slice(0, 16).replace("T", " ")}`;

/** The `:backupId` path parameter, checked (404 when malformed). */
const backupIdParam = Effect.flatMap(routeParam("backupId"), (raw) =>
	attemptSync(() => backupIdOf(raw))
);

/**
 * Backups [backups] (v4 F2: merged local + offsite records, works while
 * hibernated), as Effects.
 */
export function createBackupRoutes(deps: AppDeps) {
	const app = new Hono<AppEnv>();
	const routes = effectRoutes(deps);
	app.use("*", requireUser(deps));

	app.get(
		"/:id/backups",
		routes.server(
			"backups",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const { server } = yield* CurrentServer;
				const { offsite } = yield* Deps;
				return c.json(yield* attempt(() => offsite.list(server)));
			})
		)
	);

	app.post(
		"/:id/backups",
		routes.server(
			"backups",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const user = yield* CurrentUser;
				const { server, serverId } = yield* CurrentServer;
				const { offsite } = yield* Deps;
				const { hub } = yield* AgentTunnel;
				const input = yield* jsonBody(
					CreateBackupInputSchema.extend({
						name: CreateBackupInputSchema.shape.name.default(defaultName),
					})
				);
				yield* attemptSync(() => assertBackupsAllowed(server));
				const wantOffsite =
					input.offsite ??
					(yield* attempt(() => offsite.defaultOffsite(server)));
				if (wantOffsite && input.offsite) {
					// An explicit request must be possible (409 otherwise).
					const listing = yield* attempt(() => offsite.list(server));
					if (!listing.offsite.enabled) {
						return yield* Effect.fail(
							failureFromHttp(offsiteUnavailable(listing.offsite.reason))
						);
					}
					const { slots, slotsUsed } = listing.offsite;
					if (slotsUsed >= slots) {
						return yield* Effect.fail(failureFromHttp(slotsFull(slots)));
					}
				}
				extendRequestTimeout(c, rpcTimeoutFor("backup.create"));
				const backup = yield* attempt(() =>
					hub.call(serverId, "backup.create", {
						name: input.name,
					})
				);
				yield* attempt(() =>
					logActivity({
						message: `Backup "${backup.name}" started`,
						metadata: { backupId: backup.id, offsite: wantOffsite },
						serverId,
						type: "backup.create",
						userId: user.id,
					})
				);
				const record = yield* attempt(() =>
					offsite.recordCreated(serverId, backup, user.id, wantOffsite)
				);
				return c.json(record, 201);
			})
		)
	);

	/** v4 F2: copy an existing local backup offsite. */
	app.post(
		"/:id/backups/:backupId/offsite",
		routes.server(
			"backups",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const user = yield* CurrentUser;
				const { server, serverId } = yield* CurrentServer;
				const { bus, offsite } = yield* Deps;
				const backupId = yield* backupIdParam;
				yield* attemptSync(() => assertBackupsAllowed(server));
				// Answers within seconds; a long copy goes on in the background.
				const record = yield* attempt(() =>
					startOffsiteCopy(
						{ bus, offsite },
						{ backupId, serverId, userId: user.id }
					)
				);
				return c.json(record);
			})
		)
	);

	/**
	 * v4 F2: download a remote copy (302 to a presigned GET). Runs to the end
	 * when the client leaves, so the download is always in the activity log.
	 */
	app.get(
		"/:id/backups/:backupId/download",
		routes.server(
			"backups",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const user = yield* CurrentUser;
				const { server, serverId } = yield* CurrentServer;
				const { offsite } = yield* Deps;
				const backupId = yield* backupIdParam;
				if (isAdopted(server)) {
					const copy = yield* attempt(() =>
						BackupRecord.findOne({ backupId, serverId: server._id })
							.select({ uploadedAt: 1 })
							.lean()
							.exec()
					);
					yield* attemptSync(() => assertCopyChecked(server, copy?.uploadedAt));
				}
				const url = yield* attempt(() =>
					offsite.downloadUrl(serverId, backupId)
				);
				yield* attempt(() =>
					logActivity({
						message: "Offsite backup downloaded",
						metadata: { backupId },
						serverId,
						type: "backup.download",
						userId: user.id,
					})
				);
				c.header("Cache-Control", "no-store");
				return c.redirect(url, 302);
			}),
			{ runToEnd: true }
		)
	);

	app.post(
		"/:id/backups/:backupId/restore",
		routes.server(
			"backups",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const user = yield* CurrentUser;
				const { server, serverId } = yield* CurrentServer;
				const { bus, config, offsite } = yield* Deps;
				const backupId = yield* backupIdParam;
				yield* attemptSync(() => assertBackupsAllowed(server));
				// Starts paused: a restore stops a running game and starts it again.
				yield* attemptSync(() =>
					assertRestartAllowed(
						startsSwitchFor(config, server),
						server.powerState
					)
				);
				// Answers within seconds; a long restore goes on in the background.
				yield* attempt(() =>
					startRestore({ bus, offsite }, { backupId, server, userId: user.id })
				);
				yield* attempt(() =>
					logActivity({
						message: "Backup restore started",
						metadata: { backupId },
						serverId,
						type: "backup.restore",
						userId: user.id,
					})
				);
				return c.json({ ok: true });
			})
		)
	);

	app.delete(
		"/:id/backups/:backupId",
		routes.server(
			"backups",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const user = yield* CurrentUser;
				const { server, serverId } = yield* CurrentServer;
				const { offsite } = yield* Deps;
				const backupId = yield* backupIdParam;
				const { scope } = yield* queryParams(
					z.object({ scope: DeleteBackupScopeSchema.default("all") })
				);
				yield* attempt(() => offsite.delete(server, backupId, scope));
				yield* attempt(() =>
					logActivity({
						message:
							scope === "all"
								? "Backup deleted"
								: `Backup deleted (${scope} copy)`,
						metadata: { backupId, scope },
						serverId,
						type: "backup.delete",
						userId: user.id,
					})
				);
				return c.json({ ok: true });
			})
		)
	);

	assertServerRoutes(app);
	return app;
}
