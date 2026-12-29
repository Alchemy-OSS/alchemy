import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { PowerAction } from "@alchemy/shared/api";
import type { WakeSource } from "@alchemy/shared/observability";
import { planStorageOwed } from "@alchemy/shared/plan-storage";

import type { BillingService } from "../billing/service";
import type { FlexService } from "../flex/wiring";
import { currentActor } from "../lib/actor-context";
import { assertNotAdopted } from "../lib/adopted";
import { conflict, paymentRequired } from "../lib/errors";
import { withServerActionLock } from "../lib/server-action-lock";
import { assertStartsAllowed, startsSwitchFor } from "../lib/starts-paused";
import type { TunnelHub } from "../tunnel/hub";
import type { AppDeps } from "../types";
import { logActivity } from "./activity";
import { assertEulaAccepted } from "./server-rules";
import { assertTrialCanRun } from "./trial";

export interface PowerResult {
	ok: true;
	/** Set when the action was turned into a provisioning job (start on a hibernated server). */
	queued?: "wake";
}

const WAKEABLE = new Set(["hibernated", "hibernating"]);
const HIBERNATABLE = new Set(["active", "installing", "unreachable", "error"]);
/** Statuses a full redeploy applies to (a stuck start too, see `queueRedeploy`). */
const REDEPLOYABLE = new Set(["active", "installing", "unreachable", "error"]);
/** VM is up but the agent never said hello; recoverable once no job is pending. */
export const STUCK_STARTING = new Set(["provisioning", "waking"]);

/** A server whose deletion is pending (or failed) only accepts another DELETE. */
function assertNotDeleting(server: GameServerDoc): void {
	if (server.desiredState === "deleted") {
		throw conflict(
			"This server is being deleted; retry the deletion instead",
			"invalid_state"
		);
	}
}

/** What a wake needs: the billing gate, the job queue and the store. */
export type WakeDeps = Pick<AppDeps, "queue" | "store"> & {
	billing: Pick<BillingService, "canRun">;
	/** #117: pays a Flex server's first hour (absent: no Flex servers here). */
	flex?: Pick<FlexService, "payFirstHour">;
};

/** v6 L13: the `source` label of a wake. */
export function wakeSourceOf(
	explicit: WakeSource | undefined,
	userId: string | null
): WakeSource {
	if (explicit) {
		return explicit;
	}
	if (!userId) {
		return "schedule";
	}
	return currentActor()?.actorType === "api_key" ? "api" : "manual";
}

/** Queue a wake for a hibernated server (shared by /wake and power "start"). */
export async function queueWake(
	deps: WakeDeps,
	server: GameServerDoc,
	userId: string | null,
	activity: {
		message?: string;
		metadata?: Record<string, unknown>;
		/**
		 * v6 L13: who asked (wake-to-ready histogram). Default: `api` for API
		 * key requests, `manual` for a user, `schedule` without one.
		 */
		source?: WakeSource;
		type?: string;
	} = {}
): Promise<GameServerDoc> {
	assertNotAdopted(server, "be woken");
	// Starts paused: refused before anything is canceled, saved or queued.
	assertStartsAllowed(startsSwitchFor(deps.queue, server));
	assertNotDeleting(server);
	if (server.suspendedAt || server.status === "suspended") {
		throw paymentRequired(
			"This server is suspended until the subscription is paid"
		);
	}
	// #82: its disk has extra storage that is not paid (files are kept).
	if (planStorageOwed(server.planStorage)) {
		throw paymentRequired(
			"The extra storage of this server is not paid; pay for it to wake the server. Your files are kept"
		);
	}
	// Same gate as wake-on-connect, for every way of waking (REST, socket,
	// AI, schedules): a lapsed period must not keep an unpaid server running.
	if (!deps.billing.canRun(server)) {
		throw paymentRequired(
			"The subscription period for this server has ended; renew it to wake the server"
		);
	}
	// v4 F10: trial servers wake only while the owner has free hours left.
	await assertTrialCanRun(server);
	if (
		!(
			WAKEABLE.has(server.status) ||
			(server.status === "error" && server.desiredState === "hibernated")
		)
	) {
		throw conflict(
			`Cannot wake a server that is ${server.status}`,
			"invalid_state"
		);
	}
	// #117: a Flex server wakes only once its first hour is paid from credit.
	await deps.flex?.payFirstHour(server);
	const serverId = server._id.toString();
	const updated = await supersedeWith(deps, serverId, "wake", {
		activity: {
			message: activity.message ?? "Wake requested",
			metadata: activity.metadata,
			serverId,
			type: activity.type ?? "server.wake",
			userId,
		},
		set: {
			desiredState: "running",
			statusMessage: "Wake queued",
			// v6 L13: observed when the agent first reports the game running.
			wakeRequest: {
				at: new Date(),
				source: wakeSourceOf(activity.source, userId),
			},
		},
	});
	return updated ?? server;
}

/**
 * #64: the state a wake or hibernate may still change. A deletion claimed
 * after the caller loaded the server wins: its desired state is not
 * overwritten and its destroy job is not canceled.
 */
export const NOT_BEING_DELETED = {
	desiredState: { $ne: "deleted" },
	status: { $nin: ["deleting", "deleted"] },
} as const;

/**
 * Replace a server's queued jobs with one `action` job. `set` is saved
 * first, on a server that is not being deleted (409 otherwise, with
 * nothing canceled or queued); then the queued jobs are canceled and the
 * activity recorded, and the job is queued last (it must not be canceled
 * with them, and its own entries come later in the feed).
 */
async function supersedeWith(
	deps: Pick<AppDeps, "queue" | "store">,
	serverId: string,
	action: "hibernate" | "wake",
	change: {
		activity: Parameters<typeof logActivity>[0];
		set: Record<string, unknown>;
	}
): Promise<GameServerDoc | null> {
	const updated = await deps.store.update(
		serverId,
		{ $set: change.set },
		NOT_BEING_DELETED
	);
	if (!updated) {
		throw conflict(
			"This server is being deleted; retry the deletion instead",
			"invalid_state"
		);
	}
	await Promise.all([
		deps.queue.cancelQueued(serverId, `Superseded by ${action}`),
		logActivity(change.activity),
	]);
	await deps.queue.enqueue(serverId, action);
	return updated;
}

export interface HibernateResult {
	/** False when the server was already hibernated / hibernating (no job queued). */
	queued: boolean;
	server: GameServerDoc;
}

/**
 * Queue a hibernate (shared by /hibernate, schedules and plan changes).
 * Idempotent for servers that are already hibernated or hibernating.
 */
export async function queueHibernate(
	deps: Pick<AppDeps, "queue" | "store">,
	server: GameServerDoc,
	userId: string | null,
	options: { message?: string; reason?: string } = {}
): Promise<HibernateResult> {
	assertNotAdopted(server, "hibernate");
	if (server.status === "hibernated" || server.status === "hibernating") {
		return {
			queued: false,
			server: deps.queue.startsPaused
				? await callOffHeldWake(deps, server, userId)
				: server,
		};
	}
	assertNotDeleting(server);
	const serverId = server._id.toString();
	const stuck =
		STUCK_STARTING.has(server.status) &&
		!(await deps.queue.hasPendingJob(serverId));
	// v5 B3: a wake waiting for capacity (no VM) can be called off.
	const waitingForCapacity =
		server.status === "waking" && Boolean(server.wakeCapacity);
	if (!(HIBERNATABLE.has(server.status) || stuck || waitingForCapacity)) {
		throw conflict(
			`Cannot hibernate a server that is ${server.status}`,
			"invalid_state"
		);
	}
	const updated = await supersedeWith(deps, serverId, "hibernate", {
		activity: {
			message: options.message ?? "Hibernation requested",
			metadata: options.reason ? { reason: options.reason } : undefined,
			serverId,
			type: "server.hibernate",
			userId,
		},
		set: { desiredState: "hibernated", statusMessage: "Hibernation queued" },
	});
	return { queued: true, server: updated ?? server };
}

/**
 * Starts paused: an asleep server whose wake the queue holds (queued by a
 * payment or just before the switch came on) stays asleep when its user
 * hibernates it. The held wake is canceled, so the server does not wake
 * by itself once the switch is off.
 */
async function callOffHeldWake(
	deps: Pick<AppDeps, "queue" | "store">,
	server: GameServerDoc,
	userId: string | null
): Promise<GameServerDoc> {
	if (server.desiredState !== "running") {
		return server;
	}
	const serverId = server._id.toString();
	const [, updated] = await Promise.all([
		deps.queue.cancelQueued(serverId, "Superseded by hibernate"),
		deps.store.update(
			serverId,
			{
				$set: {
					desiredState: "hibernated",
					statusMessage: null,
					wakeRequest: null,
				},
			},
			NOT_BEING_DELETED
		),
		logActivity({
			message: "Hibernation requested",
			serverId,
			type: "server.hibernate",
			userId,
		}),
	]);
	return updated ?? server;
}

/**
 * Queue a full redeploy (POST /redeploy): re-run the infrastructure
 * deploy of a running server, e.g. after an infra or agent update.
 */
export async function queueRedeploy(
	deps: Pick<AppDeps, "queue" | "store">,
	server: GameServerDoc,
	userId: string
): Promise<GameServerDoc> {
	assertNotAdopted(server, "be redeployed");
	// Starts paused: a redeploy stops the game and starts it again.
	assertStartsAllowed(startsSwitchFor(deps.queue, server));
	assertEulaAccepted(server);
	const serverId = server._id.toString();
	const stuck =
		STUCK_STARTING.has(server.status) &&
		!(await deps.queue.hasPendingJob(serverId));
	if (
		!(REDEPLOYABLE.has(server.status) || stuck) ||
		server.desiredState !== "running"
	) {
		throw conflict(
			`Cannot redeploy a server that is ${server.status}`,
			"invalid_state"
		);
	}
	await deps.queue.enqueue(serverId, "redeploy");
	await logActivity({
		message: "Redeploy requested",
		serverId,
		type: "server.redeploy",
		userId,
	});
	const updated = await deps.store.update(serverId, {
		$set: { statusMessage: "Redeploy queued" },
	});
	return updated ?? server;
}

/** Power action via the tunnel; "start" on a hibernated server queues a wake instead. */
export async function performPower(
	deps: WakeDeps & { hub: Pick<TunnelHub, "call"> },
	server: GameServerDoc,
	action: PowerAction,
	userId: string | null
): Promise<PowerResult> {
	// Starts paused: stop and kill go on; a start or restart is refused
	// before anything is sent or queued.
	if (action === "start" || action === "restart") {
		assertStartsAllowed(startsSwitchFor(deps.queue, server));
	}
	assertNotDeleting(server);
	// v5 B7: a user (re)start needs the game's EULA accepted; automatic
	// starts (schedules: no user) keep a pre-v5 server's behaviour.
	if (userId !== null && (action === "start" || action === "restart")) {
		assertEulaAccepted(server);
	}
	const serverId = server._id.toString();
	if (
		action === "start" &&
		(WAKEABLE.has(server.status) || server.desiredState === "hibernated")
	) {
		await queueWake(deps, server, userId);
		return { ok: true, queued: "wake" };
	}
	if (server.suspendedAt) {
		throw paymentRequired(
			"This server is suspended until the subscription is paid"
		);
	}
	await withServerActionLock(serverId, async () => {
		await deps.hub.call(serverId, `power.${action}`, {});
		await logActivity({
			message: `Power ${action}`,
			serverId,
			type: `power.${action}`,
			userId,
		});
	});
	return { ok: true };
}
