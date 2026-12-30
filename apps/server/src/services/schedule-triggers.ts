import { toObjectId } from "@alchemy/db/ids";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { Schedule } from "@alchemy/db/models/schedule.model";
import type { PlayersSnapshot } from "@alchemy/shared/players";
import { PLAYERS_POLL_INTERVAL_MS } from "@alchemy/shared/protocol";
import {
	type ChainNode,
	checkAfterChain,
	describeTrigger,
	isTriggerBlindUpdate,
	NEW_SCHEDULE_ID,
	parseStoredTrigger,
	playerTriggerEvents,
	powerTriggerEvent,
	schedulesForOccurrence,
	settlePlayerEvents,
	TRIGGER_BLIND_UPDATE_MESSAGE,
	TRIGGER_EVENT_LABELS,
	type TriggerCandidate,
	type TriggerOccurrence,
} from "@alchemy/shared/schedule-triggers";
import {
	MAX_AFTER_CHAIN_DEPTH,
	type ScheduleRunStatus,
	type ScheduleTriggerEvent,
} from "@alchemy/shared/schedules";

import { badRequest, conflict } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import { onceRunAt } from "../scheduler/cron";
import { chainCheckNeeded } from "./schedule-chain";

const log = createLogger("schedule.triggers");

/**
 * Player events of one server are collected for this long after the first
 * one, then each event starts its schedules once (a join and leave burst
 * gives one run). The agent pushes player lists at most every
 * PLAYERS_POLL_INTERVAL_MS, so one window spans two pushes.
 */
export const PLAYER_EVENT_DEBOUNCE_MS = PLAYERS_POLL_INTERVAL_MS;

/** Trigger kinds this engine starts (cron and once run from the clock). */
export type EngineTriggerKind = "event" | "after";

export interface TriggerSchedule extends TriggerCandidate {
	name: string;
}

export interface TriggerServerState {
	desiredState: string;
	status: string;
}

type Timer = ReturnType<typeof setTimeout>;

export interface ScheduleTriggerDeps {
	clearTimer?: (timer: Timer) => void;
	debounceMs?: number;
	/**
	 * Every schedule of a server (default: MongoDB). The cron and once ones
	 * start nothing here, but an "after" run names the schedule it follows.
	 */
	findSchedules?: (serverId: string) => Promise<TriggerSchedule[]>;
	/** Status of a server for the asleep check (default: MongoDB). */
	loadServer?: (serverId: string) => Promise<TriggerServerState | null>;
	/**
	 * Claim and start one run (Scheduler.runTriggered): the same atomic
	 * claim, creator check, steps and log as a cron run. False when the
	 * claim was refused (running, too soon after the last run, disabled).
	 */
	run: (input: {
		cause: string;
		depth: number;
		kind: EngineTriggerKind;
		scheduleId: string;
	}) => Promise<boolean>;
	setTimer?: (fn: () => void, ms: number) => Timer;
}

type PlayerView = Pick<PlayersSnapshot, "online" | "players" | "supported">;

const EMPTY_PLAYERS: PlayerView = { online: 0, players: [], supported: true };

async function findTriggerSchedules(
	serverId: string
): Promise<TriggerSchedule[]> {
	const docs = await Schedule.find({ serverId: toObjectId(serverId) })
		.select({ enabled: 1, name: 1, trigger: 1 })
		.lean()
		.exec();
	return docs.map((doc) => ({
		enabled: Boolean(doc.enabled),
		id: doc._id.toString(),
		name: doc.name,
		trigger: doc.trigger,
	}));
}

async function loadServerState(
	serverId: string
): Promise<TriggerServerState | null> {
	const server = await GameServer.findById(serverId)
		.select({ desiredState: 1, status: 1 })
		.lean()
		.exec();
	return server
		? {
				desiredState: String(server.desiredState),
				status: String(server.status),
			}
		: null;
}

/**
 * Whether events of a server may start schedules: only while it is awake
 * and meant to run. An event or "after" schedule never wakes a server by
 * itself, because a wake costs the customer money; only a `wake` step of a
 * cron or once schedule wakes a sleeping server. While a server goes to
 * sleep its game stops, and that stop must not start anything either.
 */
export function eventsMayFire(server: TriggerServerState | null): boolean {
	return (
		server !== null &&
		server.status === "active" &&
		server.desiredState === "running"
	);
}

/**
 * Turns what the control plane learns about a server (game power state,
 * player lists, the end of a schedule run) into triggered runs.
 * Everything here is in memory: an event lost while the control plane
 * restarts is acceptable, a double run is not, and the claim in the
 * scheduler makes sure of that.
 */
export class ScheduleTriggerEngine {
	private readonly deps: ScheduleTriggerDeps;
	private readonly debounceMs: number;
	private readonly setTimer: (fn: () => void, ms: number) => Timer;
	private readonly clearTimer: (timer: Timer) => void;
	private readonly findSchedules: (
		serverId: string
	) => Promise<TriggerSchedule[]>;
	private readonly loadServer: (
		serverId: string
	) => Promise<TriggerServerState | null>;
	/** Last player list per server (the baseline for joins and leaves). */
	private readonly players = new Map<string, PlayerView>();
	/** Player events waiting for the end of their debounce window. */
	private readonly pending = new Map<
		string,
		{ events: ScheduleTriggerEvent[]; timer: Timer }
	>();
	/** "after" runs waiting for their delay. */
	private readonly delayed = new Set<Timer>();
	private stopped = false;

	constructor(deps: ScheduleTriggerDeps) {
		this.deps = deps;
		this.debounceMs = deps.debounceMs ?? PLAYER_EVENT_DEBOUNCE_MS;
		this.setTimer =
			deps.setTimer ??
			((fn, ms) => {
				const timer = setTimeout(fn, ms);
				timer.unref?.();
				return timer;
			});
		this.clearTimer = deps.clearTimer ?? ((timer) => clearTimeout(timer));
		this.findSchedules = deps.findSchedules ?? findTriggerSchedules;
		this.loadServer = deps.loadServer ?? loadServerState;
	}

	/** Drop every waiting event and delay (the scheduler is stopping). */
	stop(): void {
		this.stopped = true;
		for (const { timer } of this.pending.values()) {
			this.clearTimer(timer);
		}
		for (const timer of this.delayed) {
			this.clearTimer(timer);
		}
		this.pending.clear();
		this.delayed.clear();
		this.players.clear();
	}

	/** The game's power state changed (agent `state` event). */
	powerChanged(
		serverId: string,
		previous: string | null | undefined,
		next: string
	): Promise<void> {
		if (next === "running" || next === "stopped" || next === "crashed") {
			// A game that starts or stops has nobody online; the stop of a game
			// is not "the last player left".
			this.players.set(serverId, EMPTY_PLAYERS);
			this.dropPending(serverId);
		}
		const event = powerTriggerEvent(previous, next);
		if (!event) {
			return Promise.resolve();
		}
		return this.dispatch(serverId, { event, kind: "event" }, 0);
	}

	/** A new player list from the agent (`players` event). */
	playersChanged(serverId: string, snapshot: PlayerView): void {
		if (!snapshot.supported || this.stopped) {
			return;
		}
		const previous = this.players.get(serverId);
		this.players.set(serverId, snapshot);
		if (!previous) {
			// No baseline (the control plane started while players were on):
			// this list becomes the baseline, no event.
			return;
		}
		const events = playerTriggerEvents(previous, snapshot);
		if (events.length === 0) {
			return;
		}
		const waiting = this.pending.get(serverId);
		if (waiting) {
			waiting.events.push(...events);
			return;
		}
		const timer = this.setTimer(() => {
			this.flushPlayers(serverId).catch((error) =>
				log.warn("player trigger failed", {
					error: errorMessage(error),
					serverId,
				})
			);
		}, this.debounceMs);
		this.pending.set(serverId, { events, timer });
	}

	/** End of a debounce window: each event of the burst starts its schedules once. */
	async flushPlayers(serverId: string): Promise<void> {
		const waiting = this.pending.get(serverId);
		if (!waiting) {
			return;
		}
		this.pending.delete(serverId);
		const online = this.players.get(serverId)?.online ?? 0;
		for (const event of settlePlayerEvents(waiting.events, online)) {
			await this.dispatch(serverId, { event, kind: "event" }, 0);
		}
	}

	/**
	 * A run of a schedule ended. `depth` is the number of "after" links that
	 * led to it (0 for a cron, once, event or manual run).
	 */
	runFinished(input: {
		depth: number;
		scheduleId: string;
		serverId: string;
		status: ScheduleRunStatus;
	}): Promise<void> {
		return this.dispatch(
			input.serverId,
			{ kind: "after", scheduleId: input.scheduleId, status: input.status },
			input.depth + 1
		);
	}

	private dropPending(serverId: string): void {
		const waiting = this.pending.get(serverId);
		if (waiting) {
			this.clearTimer(waiting.timer);
			this.pending.delete(serverId);
		}
	}

	private async dispatch(
		serverId: string,
		occurrence: TriggerOccurrence,
		depth: number
	): Promise<void> {
		if (this.stopped) {
			return;
		}
		if (!eventsMayFire(await this.loadServer(serverId))) {
			return;
		}
		const schedules = await this.findSchedules(serverId);
		const matches = schedulesForOccurrence(schedules, occurrence);
		if (matches.length === 0) {
			return;
		}
		const names = new Map(schedules.map((s) => [s.id, s.name]));
		for (const schedule of matches) {
			const trigger = parseStoredTrigger(schedule.trigger);
			if (occurrence.kind === "event") {
				await this.start(serverId, {
					cause: TRIGGER_EVENT_LABELS[occurrence.event],
					depth: 0,
					kind: "event",
					scheduleId: schedule.id,
				});
				continue;
			}
			if (depth > MAX_AFTER_CHAIN_DEPTH) {
				// Saving refuses longer chains; this catches two edits racing.
				log.warn("after chain too long; run dropped", {
					scheduleId: schedule.id,
					serverId,
				});
				continue;
			}
			const cause =
				describeTrigger(schedule.trigger, (id) => names.get(id) ?? null) ??
				"After another schedule";
			const delaySeconds =
				trigger?.kind === "after" ? (trigger.delaySeconds ?? 0) : 0;
			const input = {
				cause,
				depth,
				kind: "after" as const,
				scheduleId: schedule.id,
			};
			if (delaySeconds > 0) {
				this.later(serverId, input, delaySeconds * 1000);
			} else {
				await this.start(serverId, input);
			}
		}
	}

	private later(
		serverId: string,
		input: Parameters<ScheduleTriggerDeps["run"]>[0],
		ms: number
	): void {
		const timer = this.setTimer(() => {
			this.delayed.delete(timer);
			this.startAwake(serverId, input).catch((error) =>
				log.warn("delayed schedule trigger failed", {
					error: errorMessage(error),
					scheduleId: input.scheduleId,
				})
			);
		}, ms);
		this.delayed.add(timer);
	}

	/** After a delay the server may have gone to sleep: check again. */
	private async startAwake(
		serverId: string,
		input: Parameters<ScheduleTriggerDeps["run"]>[0]
	): Promise<void> {
		if (this.stopped || !eventsMayFire(await this.loadServer(serverId))) {
			return;
		}
		await this.start(serverId, input);
	}

	private async start(
		serverId: string,
		input: Parameters<ScheduleTriggerDeps["run"]>[0]
	): Promise<void> {
		try {
			await this.deps.run(input);
		} catch (error) {
			log.warn("schedule trigger failed", {
				error: errorMessage(error),
				scheduleId: input.scheduleId,
				serverId,
			});
		}
	}
}

// ---------------------------------------------------------------------------
// Checks when a schedule is saved (called by the schedule routes)
// ---------------------------------------------------------------------------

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
 * a schedule of another server, and a "once" date that has passed.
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
		!onceRunAt(trigger.at, input.timezone, input.now ?? new Date())
	) {
		const message = "Pick a date and time in the future";
		throw badRequest(message, [{ message, path: "trigger" }]);
	}
}

// ---------------------------------------------------------------------------
// Hooks: one line where the control plane learns about an event
// ---------------------------------------------------------------------------

let current: ScheduleTriggerEngine | null = null;

/** Set by the scheduler when it starts (null when it stops). */
export function setScheduleTriggerEngine(
	engine: ScheduleTriggerEngine | null
): void {
	current = engine;
}

export function scheduleTriggerEngine(): ScheduleTriggerEngine | null {
	return current;
}

/** Hook (tunnel `state` event). Never throws and never blocks the caller. */
export function noteServerPower(
	serverId: string,
	previous: string | null | undefined,
	next: string
): void {
	current
		?.powerChanged(serverId, previous, next)
		.catch((error) =>
			log.warn("power trigger failed", { error: errorMessage(error), serverId })
		);
}

/** Hook (tunnel `players` event). Never throws and never blocks the caller. */
export function noteServerPlayers(
	serverId: string,
	snapshot: PlayerView
): void {
	try {
		current?.playersChanged(serverId, snapshot);
	} catch (error) {
		log.warn("player trigger failed", { error: errorMessage(error), serverId });
	}
}
