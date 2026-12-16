/**
 * Power actions from the servers dashboard: which servers an action applies
 * to, when to ask first, running it over many servers a few at a time, and
 * the one-line result. Pure logic, no network.
 */

import type { GameServerDto } from "@alchemy/shared/api";

import { keepsAddress } from "@/lib/static-ip";

export type FleetAction = "start" | "stop" | "restart" | "wake" | "sleep";

export const FLEET_ACTIONS: readonly FleetAction[] = [
	"start",
	"wake",
	"restart",
	"sleep",
	"stop",
];

export const FLEET_ACTION_LABELS: Record<FleetAction, string> = {
	restart: "Restart",
	sleep: "Sleep",
	start: "Start",
	stop: "Stop",
	wake: "Wake",
};

/** "Restarting 2 of 4" while a bulk action runs. */
export const FLEET_ACTION_PROGRESS: Record<FleetAction, string> = {
	restart: "Restarting",
	sleep: "Putting to sleep",
	start: "Starting",
	stop: "Stopping",
	wake: "Waking up",
};

/** "3 restarted": what happened to the servers that took the action. */
const FLEET_ACTION_DONE: Record<FleetAction, string> = {
	restart: "restarted",
	sleep: "going to sleep",
	start: "started",
	stop: "stopped",
	wake: "waking up",
};

type ActionsFor<T> = (server: T) => readonly FleetAction[];

/** The selected servers an action applies to right now, and the rest. */
export function bulkTargets<T>(
	servers: readonly T[],
	action: FleetAction,
	actionsFor: ActionsFor<T>
): { skipped: T[]; targets: T[] } {
	const targets: T[] = [];
	const skipped: T[] = [];
	for (const server of servers) {
		if (actionsFor(server).includes(action)) {
			targets.push(server);
		} else {
			skipped.push(server);
		}
	}
	return { skipped, targets };
}

/** How many of the selected servers each action applies to. */
export function bulkActionCounts<T>(
	servers: readonly T[],
	actionsFor: ActionsFor<T>
): Record<FleetAction, number> {
	const counts: Record<FleetAction, number> = {
		restart: 0,
		sleep: 0,
		start: 0,
		stop: 0,
		wake: 0,
	};
	for (const server of servers) {
		for (const action of actionsFor(server)) {
			counts[action] += 1;
		}
	}
	return counts;
}

/**
 * "Start" from the keyboard means "bring it up": start a stopped server,
 * wake a sleeping one. Null when the action does not apply right now.
 */
export function resolveRowAction(
	wanted: "start" | "restart" | "stop",
	available: readonly FleetAction[]
): FleetAction | null {
	if (wanted === "start") {
		if (available.includes("start")) {
			return "start";
		}
		return available.includes("wake") ? "wake" : null;
	}
	return available.includes(wanted) ? wanted : null;
}

/**
 * Whether to ask before acting. Stopping or restarting several servers at
 * once always asks; one server asks only when players are known to be on
 * it. Sleep always asks, like the Sleep button in the panel. Starting and
 * waking never ask: nothing is lost by them.
 */
export function needsConfirm(
	action: FleetAction,
	targetCount: number,
	playersOnline: number
): boolean {
	if (action === "sleep") {
		return true;
	}
	if (action !== "stop" && action !== "restart") {
		return false;
	}
	return targetCount > 1 || playersOnline > 0;
}

function plural(count: number, word: string): string {
	return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** Same facts as the panel's sleep question (`power-controls.tsx`). */
const SLEEP_NOTE = {
	many: "Each world is saved, then the servers turn off.",
	one: "The world is saved, then the server turns off.",
} as const;

/** What the questions need to know about a server. */
type ConfirmTarget = Pick<GameServerDto, "name"> &
	Partial<Pick<GameServerDto, "location" | "staticIp">>;

/** Files are always kept; the address only where {@link keepsAddress} says so. */
function keptNote(targets: readonly ConfirmTarget[]): string {
	const sameAddress = targets.every(
		({ location, staticIp }) =>
			location !== undefined && keepsAddress({ location, staticIp })
	);
	if (sameAddress) {
		return targets.length === 1
			? "Your files are kept and the address stays the same."
			: "Your files and addresses are kept.";
	}
	return targets.length === 1
		? "Your files are kept. Without a static IP the address may change when it wakes."
		: "Your files are kept. A server without a static IP may get a new address when it wakes.";
}

/** Title, button and note of the sleep question (null for the other actions). */
function sleepCopy(
	action: FleetAction,
	targets: readonly ConfirmTarget[]
): { confirmLabel: string; note: string; title: string } | null {
	if (action !== "sleep") {
		return null;
	}
	const [first] = targets;
	if (targets.length === 1 && first) {
		return {
			confirmLabel: "Put to sleep",
			note: `${SLEEP_NOTE.one} ${keptNote(targets)}`,
			title: `Put ${first.name} to sleep?`,
		};
	}
	return {
		confirmLabel: `Put ${targets.length} to sleep`,
		note: `${SLEEP_NOTE.many} ${keptNote(targets)}`,
		title: `Put ${plural(targets.length, "server")} to sleep?`,
	};
}

/** What the action means for players, or null when there is nothing to say. */
function playersNote(
	action: FleetAction,
	single: boolean,
	playersOnline: number
): string | null {
	if (playersOnline > 0) {
		const who =
			playersOnline === 1
				? "1 player is online and"
				: `${playersOnline} players are online and`;
		return action === "restart"
			? `${who} will be disconnected while ${single ? "it restarts" : "they restart"}.`
			: `${who} will be disconnected.`;
	}
	if (action === "restart") {
		return single
			? "Players cannot join while it restarts."
			: "Players cannot join while they restart.";
	}
	if (action === "stop") {
		return single
			? "Players cannot join until you start it again."
			: "Players cannot join until you start them again.";
	}
	return null;
}

/** Title and text of the "are you sure" dialog. */
export function confirmCopy(
	action: FleetAction,
	targets: readonly ConfirmTarget[],
	playersOnline: number,
	skippedCount = 0
): { confirmLabel: string; description: string; title: string } {
	const label = FLEET_ACTION_LABELS[action];
	const [first] = targets;
	const single = targets.length === 1 && first;
	const sleep = sleepCopy(action, targets);
	const parts: string[] = [];
	const players = playersNote(action, Boolean(single), playersOnline);
	if (players) {
		parts.push(players);
	}
	if (sleep) {
		parts.push(sleep.note);
	}
	if (skippedCount > 0) {
		parts.push(
			`${plural(skippedCount, "selected server")} cannot ${label.toLowerCase()} right now and will be left alone.`
		);
	}
	if (sleep) {
		return {
			confirmLabel: sleep.confirmLabel,
			description: parts.join(" "),
			title: sleep.title,
		};
	}
	return {
		confirmLabel: single ? label : `${label} ${targets.length}`,
		description: parts.join(" "),
		title: single
			? `${label} ${first.name}?`
			: `${label} ${plural(targets.length, "server")}?`,
	};
}

export interface BulkOutcome<T> {
	failed: { error: string; server: T }[];
	ok: T[];
}

/**
 * Run `run` for every target, at most `concurrency` at a time. One failure
 * never stops the others; every target ends up in `ok` or `failed`, in the
 * order it was given.
 */
export async function runBulk<T>(
	targets: readonly T[],
	run: (server: T) => Promise<unknown>,
	options: {
		concurrency?: number;
		describeError?: (error: unknown) => string;
		onProgress?: (done: number, total: number) => void;
	} = {}
): Promise<BulkOutcome<T>> {
	const concurrency = Math.max(1, options.concurrency ?? 3);
	const describe =
		options.describeError ??
		((error: unknown) =>
			error instanceof Error && error.message
				? error.message
				: "Something went wrong");
	const results: ({ error: string } | null | undefined)[] = new Array(
		targets.length
	);
	let next = 0;
	let done = 0;
	const worker = async () => {
		while (next < targets.length) {
			const index = next;
			next += 1;
			const target = targets[index] as T;
			try {
				// biome-ignore lint/performance/noAwaitInLoops: each worker runs its share one at a time; Promise.all below runs the workers side by side
				await run(target);
				results[index] = null;
			} catch (error) {
				results[index] = { error: describe(error) };
			}
			done += 1;
			options.onProgress?.(done, targets.length);
		}
	};
	await Promise.all(
		Array.from({ length: Math.min(concurrency, targets.length) }, worker)
	);
	const outcome: BulkOutcome<T> = { failed: [], ok: [] };
	targets.forEach((server, index) => {
		const result = results[index];
		if (result) {
			outcome.failed.push({ error: result.error, server });
		} else {
			outcome.ok.push(server);
		}
	});
	return outcome;
}

/** How many failed names fit in the one-line result. */
const MAX_FAILED_NAMES = 3;

/**
 * The result of a bulk action in one line, "3 restarted, 1 failed: Castle",
 * plus one line per failure with its reason for the toast's small print.
 */
export function bulkSummary(
	action: FleetAction,
	outcome: BulkOutcome<{ name: string }>
): { detail: string | null; ok: boolean; title: string } {
	const done = FLEET_ACTION_DONE[action];
	const { failed, ok } = outcome;
	if (failed.length === 0) {
		return { detail: null, ok: true, title: `${ok.length} ${done}` };
	}
	const names = failed
		.slice(0, MAX_FAILED_NAMES)
		.map((entry) => entry.server.name);
	const more = failed.length - names.length;
	const failedText = `${failed.length} failed: ${names.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
	return {
		detail: failed
			.slice(0, MAX_FAILED_NAMES)
			.map((entry) => `${entry.server.name}: ${entry.error}`)
			.join("\n"),
		ok: false,
		title: ok.length > 0 ? `${ok.length} ${done}, ${failedText}` : failedText,
	};
}
