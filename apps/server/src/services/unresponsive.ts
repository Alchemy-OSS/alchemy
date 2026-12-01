import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import { hasAgentFeature } from "@alchemy/shared/agent-features";
import { CRASH_CONSOLE_TAIL_LINES } from "@alchemy/shared/crashes";
import {
	NOT_RESPONDING_SIGNATURE,
	UNRESPONSIVE_FAILED_CHECKS,
	UNRESPONSIVE_STARTUP_GRACE_MS,
	UNRESPONSIVE_WINDOW_MS,
	type UnresponsiveAction,
	type UnresponsiveEvent,
	type UnresponsiveSettingsDto,
	unresponsiveAction,
	unresponsiveMessage,
} from "@alchemy/shared/unresponsive";

import { createLogger, errorMessage } from "../lib/logger";
import type { ServerBus } from "../realtime/bus";
import { type ActivityInput, logActivity } from "./activity";
import {
	type CrashInput,
	type RecordedCrash,
	recordCrashIncident,
} from "./crash-incidents";
import type { ServerStore } from "./server-store";

const log = createLogger("unresponsive");

/** Activity of a `detected` event (the notifier sends it as `server.crashed`). */
export const UNRESPONSIVE_ACTIVITY = "power.unresponsive";
/** Activity of a `recovered` event (no notification). */
export const RESPONDING_ACTIVITY = "power.responding";
/** Activity of a changed setting. */
export const UNRESPONSIVE_SETTING_ACTIVITY = "server.unresponsive_setting";

const ACTION_LABELS: Record<UnresponsiveAction, string> = {
	notify: "notify only",
	off: "do nothing",
	restart: "notify and restart",
};

/** GET / PUT /api/servers/:id/unresponsive answer. */
export function unresponsiveSettingsDto(
	server: Pick<GameServerDoc, "agent" | "unresponsive">
): UnresponsiveSettingsDto {
	return {
		action: unresponsiveAction(server.unresponsive),
		agentSupported: hasAgentFeature(server.agent?.features, "hung-detect"),
		failedChecks: UNRESPONSIVE_FAILED_CHECKS,
		startupGraceSeconds: UNRESPONSIVE_STARTUP_GRACE_MS / 1000,
		windowSeconds: UNRESPONSIVE_WINDOW_MS / 1000,
	};
}

/** Activity text of a changed setting. */
export function unresponsiveSettingMessage(action: UnresponsiveAction): string {
	return `When the server stops answering: ${ACTION_LABELS[action]}`;
}

/** Activity text of a `recovered` event. */
export function respondingMessage(unansweredMs: number): string {
	const seconds = Math.max(1, Math.round(unansweredMs / 1000));
	const span =
		seconds < 120
			? `${seconds} seconds`
			: `${Math.round(seconds / 60)} minutes`;
	return `The server answers again after ${span} without an answer`;
}

/**
 * Whether a report counts: the server is meant to run and is up, and its
 * setting is not `off` (the agent may still hold an older config).
 */
export function acceptsUnresponsiveReport(
	server: Pick<GameServerDoc, "desiredState" | "status" | "unresponsive">
): boolean {
	return (
		server.desiredState === "running" &&
		server.status === "active" &&
		unresponsiveAction(server.unresponsive) !== "off"
	);
}

export interface UnresponsiveHookDeps {
	bus: Pick<ServerBus, "consoleTail">;
	/** Seams for unit tests (default: the Mongo-backed functions). */
	logActivity?: (input: ActivityInput) => Promise<void>;
	recordCrash?: (input: CrashInput) => Promise<RecordedCrash>;
	/** Platform secret (crash data redaction). */
	secret?: string | null;
	store: Pick<ServerStore, "findById" | "publish">;
}

/**
 * Detected: store a "Not responding" crash incident (folded and counted
 * toward a crash loop like crashes) and log `power.unresponsive`, which
 * the notifier sends as `server.crashed`. Recovered: log
 * `power.responding`. Failures to store the incident are logged; the
 * activity is still written.
 */
export async function handleUnresponsiveEvent(
	deps: UnresponsiveHookDeps,
	serverId: string,
	event: UnresponsiveEvent
): Promise<void> {
	const server = await deps.store.findById(serverId);
	if (!(server && acceptsUnresponsiveReport(server))) {
		return;
	}
	const writeActivity = deps.logActivity ?? logActivity;
	const baseMetadata = {
		failedChecks: event.failedChecks,
		unansweredMs: event.unansweredMs,
	};
	if (event.phase === "recovered") {
		await writeActivity({
			message: respondingMessage(event.unansweredMs),
			metadata: baseMetadata,
			serverId,
			type: RESPONDING_ACTIVITY,
		});
		return;
	}
	const crash = await storeIncident(deps, server);
	await writeActivity({
		message: unresponsiveMessage(event),
		metadata: {
			...baseMetadata,
			outcome: event.outcome ?? "notified",
			...(crash
				? {
						incidentId: crash.incident._id.toString(),
						occurrences: crash.incident.occurrences,
						signatures: crash.incident.signatureIds,
					}
				: {}),
		},
		serverId,
		type: UNRESPONSIVE_ACTIVITY,
	});
	if (crash) {
		// Open panels show the "Not responding" banner from `lastCrash`.
		const updated = await deps.store.findById(serverId);
		if (updated) {
			deps.store.publish(updated);
		}
	}
}

async function storeIncident(
	deps: UnresponsiveHookDeps,
	server: GameServerDoc
): Promise<RecordedCrash | null> {
	const serverId = server._id.toString();
	try {
		return await (deps.recordCrash ?? recordCrashIncident)({
			consoleLines: deps.bus.consoleTail(serverId, CRASH_CONSOLE_TAIL_LINES),
			secret: deps.secret,
			server,
			signatureIds: [NOT_RESPONDING_SIGNATURE.id],
		});
	} catch (error) {
		log.warn("failed to store not responding incident", {
			error: errorMessage(error),
			serverId,
		});
		return null;
	}
}
