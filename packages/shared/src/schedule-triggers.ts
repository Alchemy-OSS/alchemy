import type { PlayersSnapshot } from "./players";
import {
	MAX_AFTER_CHAIN_DEPTH,
	MIN_SCHEDULE_INTERVAL_MS,
	type ScheduleAfterOutcome,
	type ScheduleRunStatus,
	type ScheduleTrigger,
	type ScheduleTriggerEvent,
	ScheduleTriggerSchema,
} from "./schedules";

/**
 * Schedule triggers (batch 2): pure helpers shared by the control plane and
 * the panel. The schema itself is in `schedules.ts` (`ScheduleTriggerSchema`).
 *
 * Rules the control plane enforces with these helpers:
 * - A triggered run goes through the same claim, permission check and log
 *   as a cron run.
 * - Two runs of one schedule are at least MIN_SCHEDULE_INTERVAL_MS apart,
 *   counted from the end of the last run; an event inside that window is
 *   dropped and counted, never queued.
 * - "after" chains have no loops, are at most MAX_AFTER_CHAIN_DEPTH long
 *   and a schedule never runs after itself.
 */

/** Plain words for each event (editor choices and the schedule list). */
export const TRIGGER_EVENT_LABELS: Record<ScheduleTriggerEvent, string> = {
	first_player: "When the first player joins",
	player_joined: "When a player joins",
	player_left: "When a player leaves",
	server_crashed: "When the server crashes",
	server_empty: "When the last player leaves",
	server_started: "When the server starts",
	server_stopped: "When the server stops",
};

/** Plain words for the outcome of the other schedule ("After 'X' succeeds"). */
export const AFTER_OUTCOME_LABELS: Record<ScheduleAfterOutcome, string> = {
	any: "ends",
	failure: "fails",
	success: "succeeds",
};

/** A stored trigger as a valid trigger; null for cron, absent or unreadable. */
export function parseStoredTrigger(raw: unknown): ScheduleTrigger | null {
	if (raw === null || raw === undefined) {
		return null;
	}
	const parsed = ScheduleTriggerSchema.safeParse(raw);
	if (!parsed.success || parsed.data.kind === "cron") {
		return null;
	}
	return parsed.data;
}

/** "cron" for a schedule without a (readable) non-cron trigger. */
export function triggerKindOf(raw: unknown): ScheduleTrigger["kind"] {
	return parseStoredTrigger(raw)?.kind ?? "cron";
}

/** Kinds that run from the clock (`nextRunAt`): the scheduler tick claims them. */
export function runsOnClock(raw: unknown): boolean {
	const kind = triggerKindOf(raw);
	return kind === "cron" || kind === "once";
}

/**
 * Optional DTO fields for a stored schedule: `trigger` only when it is not
 * cron (so answers for cron schedules stay exactly as before) and
 * `triggerDropped` only when events were dropped.
 */
export function scheduleTriggerDtoFields(
	trigger: unknown,
	dropped?: number | null
): { trigger?: ScheduleTrigger; triggerDropped?: number } {
	const parsed = parseStoredTrigger(trigger);
	return {
		...(parsed ? { trigger: parsed } : {}),
		...(dropped && dropped > 0 ? { triggerDropped: dropped } : {}),
	};
}

/**
 * Old client view: a client that does not know triggers never sends
 * `trigger`. Such a client sees a non-cron schedule (its `cron` is still
 * there) but may not change it, because it would believe it edits a clock
 * schedule. Returns true when an update must be refused for that reason.
 */
export function isTriggerBlindUpdate(
	storedTrigger: unknown,
	input: { readonly [key: string]: unknown; trigger?: unknown }
): boolean {
	return (
		parseStoredTrigger(storedTrigger) !== null && input.trigger === undefined
	);
}

export const TRIGGER_BLIND_UPDATE_MESSAGE =
	"This schedule runs when something happens, after another schedule or once. Change it in the web panel.";

// ---------------------------------------------------------------------------
// Spacing
// ---------------------------------------------------------------------------

/**
 * Whether a triggered run may start now: the last run (of any kind) ended,
 * or started when it has no end, at least MIN_SCHEDULE_INTERVAL_MS ago.
 * Counting from the end keeps a schedule from starting itself again through
 * its own steps (a restart step fires "server started" a moment later).
 */
export function triggerSpacingOk(
	lastRun: { finishedAt: Date | null; startedAt: Date } | null | undefined,
	now: Date
): boolean {
	if (!lastRun) {
		return true;
	}
	const reference = lastRun.finishedAt ?? lastRun.startedAt;
	return now.getTime() - reference.getTime() >= MIN_SCHEDULE_INTERVAL_MS;
}

// ---------------------------------------------------------------------------
// Events from the server
// ---------------------------------------------------------------------------

const STOPPABLE = new Set(["running", "starting", "stopping"]);

/** The trigger event of a game power state change, if any. */
export function powerTriggerEvent(
	previous: string | null | undefined,
	next: string
): ScheduleTriggerEvent | null {
	if (next === "running" && previous !== "running") {
		return "server_started";
	}
	if (next === "crashed" && previous !== "crashed") {
		return "server_crashed";
	}
	if (next === "stopped" && previous && STOPPABLE.has(previous)) {
		return "server_stopped";
	}
	return null;
}

function playerKey(player: PlayersSnapshot["players"][number]): string {
	return player.uuid ?? player.steamId ?? player.name;
}

/**
 * Player events between two snapshots of one server. A snapshot without
 * player support says nothing and yields no event.
 */
export function playerTriggerEvents(
	previous: Pick<PlayersSnapshot, "online" | "players" | "supported">,
	next: Pick<PlayersSnapshot, "online" | "players" | "supported">
): ScheduleTriggerEvent[] {
	if (!(previous.supported && next.supported)) {
		return [];
	}
	const before = new Set(previous.players.map(playerKey));
	const after = new Set(next.players.map(playerKey));
	const joined =
		next.online > previous.online || [...after].some((key) => !before.has(key));
	const left =
		next.online < previous.online || [...before].some((key) => !after.has(key));
	const events: ScheduleTriggerEvent[] = [];
	if (joined) {
		events.push("player_joined");
	}
	if (left) {
		events.push("player_left");
	}
	if (previous.online === 0 && next.online > 0) {
		events.push("first_player");
	}
	if (previous.online > 0 && next.online === 0) {
		events.push("server_empty");
	}
	return events;
}

/**
 * Events of one debounce window, each once. "When the last player leaves"
 * only stands when the server is still empty at the end of the window and
 * "When the first player joins" only when someone is still online.
 */
export function settlePlayerEvents(
	events: Iterable<ScheduleTriggerEvent>,
	onlineAtEnd: number
): ScheduleTriggerEvent[] {
	const unique = new Set(events);
	if (onlineAtEnd > 0) {
		unique.delete("server_empty");
	} else {
		unique.delete("first_player");
	}
	return [...unique];
}

/** Whether an "after" schedule runs for the other schedule's run status. */
export function afterOutcomeMatches(
	on: ScheduleAfterOutcome,
	status: ScheduleRunStatus
): boolean {
	if (status === "succeeded") {
		return on === "success" || on === "any";
	}
	if (status === "failed") {
		return on === "failure" || on === "any";
	}
	// "skipped" and "running": nothing ran, nothing follows.
	return false;
}

export type TriggerOccurrence =
	| { event: ScheduleTriggerEvent; kind: "event" }
	| { kind: "after"; scheduleId: string; status: ScheduleRunStatus };

export interface TriggerCandidate {
	enabled: boolean;
	id: string;
	trigger: unknown;
}

/** Schedules (of one server) that `occurrence` starts. Pure. */
export function schedulesForOccurrence<T extends TriggerCandidate>(
	schedules: readonly T[],
	occurrence: TriggerOccurrence
): T[] {
	return schedules.filter((schedule) => {
		if (!schedule.enabled) {
			return false;
		}
		const trigger = parseStoredTrigger(schedule.trigger);
		if (!trigger) {
			return false;
		}
		if (occurrence.kind === "event") {
			return trigger.kind === "event" && trigger.event === occurrence.event;
		}
		return (
			trigger.kind === "after" &&
			trigger.scheduleId === occurrence.scheduleId &&
			schedule.id !== occurrence.scheduleId &&
			afterOutcomeMatches(trigger.on, occurrence.status)
		);
	});
}

// ---------------------------------------------------------------------------
// "after" chains
// ---------------------------------------------------------------------------

export interface ChainNode {
	id: string;
	name: string;
	trigger: unknown;
}

/** Id used for a schedule that is being created (it has no id yet). */
export const NEW_SCHEDULE_ID = "new";

function afterTarget(trigger: unknown): string | null {
	const parsed = parseStoredTrigger(trigger);
	return parsed?.kind === "after" ? parsed.scheduleId : null;
}

/**
 * Check the "after" links of one server once `edited` is saved (its id is
 * NEW_SCHEDULE_ID when it is new). Returns a plain message, or null when
 * the chain is fine: no schedule after itself, the other schedule exists
 * on this server, no loop, and no chain longer than MAX_AFTER_CHAIN_DEPTH.
 */
export function checkAfterChain(
	schedules: readonly ChainNode[],
	edited: ChainNode
): string | null {
	const nodes = new Map<string, ChainNode>();
	for (const schedule of schedules) {
		nodes.set(schedule.id, schedule);
	}
	nodes.set(edited.id, edited);
	const target = afterTarget(edited.trigger);
	if (target === null) {
		// Not an "after" schedule; it may still be the start of other chains,
		// which can only get shorter or stay the same.
		return checkDepths(nodes);
	}
	if (target === edited.id) {
		return "A schedule cannot run after itself";
	}
	if (!nodes.has(target)) {
		return "The schedule to run after was not found on this server";
	}
	const path: string[] = [edited.id];
	let current: string | null = target;
	while (current !== null && nodes.has(current)) {
		if (current === edited.id) {
			const names = [...path, edited.id].map(
				(id) => `"${nodes.get(id)?.name ?? "?"}"`
			);
			return `These schedules would start each other in a loop: ${names.join(", then ")}`;
		}
		if (path.includes(current)) {
			// A loop further up (older data), not through this schedule.
			break;
		}
		path.push(current);
		current = afterTarget(nodes.get(current)?.trigger);
	}
	return checkDepths(nodes);
}

/**
 * Number of "after" links from `id` up to a schedule that is not an
 * "after" schedule (0 for cron, event and once schedules). A link to a
 * deleted schedule does not count: it never fires.
 */
export function afterChainDepth(
	nodes: ReadonlyMap<string, ChainNode>,
	id: string
): number {
	const seen = new Set<string>([id]);
	let depth = 0;
	let next = afterTarget(nodes.get(id)?.trigger);
	while (next !== null && nodes.has(next) && !seen.has(next)) {
		depth += 1;
		seen.add(next);
		next = afterTarget(nodes.get(next)?.trigger);
	}
	return depth;
}

function checkDepths(nodes: ReadonlyMap<string, ChainNode>): string | null {
	for (const id of nodes.keys()) {
		if (afterChainDepth(nodes, id) > MAX_AFTER_CHAIN_DEPTH) {
			return `A chain of schedules that run after each other can be at most ${MAX_AFTER_CHAIN_DEPTH} long`;
		}
	}
	return null;
}

// ---------------------------------------------------------------------------
// One line for the list
// ---------------------------------------------------------------------------

const MONTHS = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
];

/** "3 Dec at 18:00" (with the year when it is not `currentYear`). */
export function formatLocalDateTime(at: string, currentYear?: number): string {
	const [date = "", time = ""] = at.split("T");
	const [year, month, day] = date.split("-").map(Number);
	const monthName = MONTHS[(month ?? 1) - 1] ?? "";
	const yearPart =
		currentYear !== undefined && year !== currentYear ? ` ${year}` : "";
	return `${day} ${monthName}${yearPart} at ${time}`;
}

function formatDelay(seconds: number): string {
	if (seconds % 60 === 0) {
		const minutes = seconds / 60;
		return `${minutes} minute${minutes === 1 ? "" : "s"}`;
	}
	return `${seconds} second${seconds === 1 ? "" : "s"}`;
}

/**
 * One line for a non-cron trigger: "When the server starts",
 * "After 'Nightly backup' succeeds", "Once on 3 Dec at 18:00". Null for
 * cron (the caller shows the cron summary as before).
 */
export function describeTrigger(
	raw: unknown,
	scheduleName: (id: string) => string | null,
	currentYear?: number
): string | null {
	const trigger = parseStoredTrigger(raw);
	if (!trigger || trigger.kind === "cron") {
		return null;
	}
	if (trigger.kind === "event") {
		return TRIGGER_EVENT_LABELS[trigger.event];
	}
	if (trigger.kind === "once") {
		return `Once on ${formatLocalDateTime(trigger.at, currentYear)}`;
	}
	const name = scheduleName(trigger.scheduleId);
	const base = name
		? `After '${name}' ${AFTER_OUTCOME_LABELS[trigger.on]}`
		: "After a schedule that was deleted";
	return trigger.delaySeconds
		? `${base}, then wait ${formatDelay(trigger.delaySeconds)}`
		: base;
}
