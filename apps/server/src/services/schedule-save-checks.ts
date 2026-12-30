import { toObjectId } from "@alchemy/db/ids";
import { Schedule } from "@alchemy/db/models/schedule.model";
import {
	type ChainNode,
	checkAfterChain,
	isTriggerBlindUpdate,
	NEW_SCHEDULE_ID,
	parseStoredTrigger,
	TRIGGER_BLIND_UPDATE_MESSAGE,
} from "@alchemy/shared/schedule-triggers";

import { badRequest, conflict } from "../lib/errors";
import { onceRunAt } from "../scheduler/cron";
import { chainCheckNeeded, onceCheckNeeded } from "./schedule-chain";

/** Checks when a schedule is saved (called by the schedule routes). */

async function chainNodes(serverId: string): Promise<ChainNode[]> {
	const docs = await Schedule.find({ serverId: toObjectId(serverId) })
		.select({ name: 1, trigger: 1 })
		.lean()
		.exec();
	return docs.map((doc) => ({
		id: doc._id.toString(),
		name: doc.name,
		trigger: doc.trigger,
	}));
}

/**
 * Refuse a create or update whose trigger cannot work, with a plain
 * message: an update from a client that does not know triggers on a
 * non-cron schedule (old client view), an "after" chain that loops, is
 * longer than MAX_AFTER_CHAIN_DEPTH or points at the schedule itself or at
 * a schedule of another server, and a "once" date that has passed (an
 * edit that changes neither the date nor the switch is fine: its run may be
 * about to start).
 */
export async function assertTriggerOnSave(input: {
	enabled: boolean;
	/** Fields sent by the client. */
	input: { trigger?: unknown };
	name: string;
	serverId: string;
	/** The stored schedule; null when creating. */
	stored: {
		_id: { toString: () => string };
		enabled?: boolean;
		timezone?: string;
		trigger?: unknown;
	} | null;
	timezone: string;
	now?: Date;
	nodes?: ChainNode[];
}): Promise<void> {
	if (input.stored && isTriggerBlindUpdate(input.stored.trigger, input.input)) {
		throw conflict(TRIGGER_BLIND_UPDATE_MESSAGE, "trigger_unsupported");
	}
	const trigger = parseStoredTrigger(
		input.input.trigger === undefined
			? input.stored?.trigger
			: input.input.trigger
	);
	const next = { enabled: input.enabled, trigger };
	if (trigger?.kind === "after" && chainCheckNeeded(input.stored, next)) {
		const problem = checkAfterChain(
			input.nodes ?? (await chainNodes(input.serverId)),
			{
				id: input.stored ? input.stored._id.toString() : NEW_SCHEDULE_ID,
				name: input.name,
				trigger,
			}
		);
		if (problem) {
			throw badRequest(problem, [{ message: problem, path: "trigger" }]);
		}
	}
	if (
		trigger?.kind === "once" &&
		input.enabled &&
		onceCheckNeeded(input.stored, { ...next, timezone: input.timezone }) &&
		!onceRunAt(trigger.at, input.timezone, input.now ?? new Date())
	) {
		const message = "Pick a date and time in the future";
		throw badRequest(message, [{ message, path: "trigger" }]);
	}
}
