/**
 * Server groups on the dashboard: the group filter, "group by server
 * group", which servers a bulk action may put to sleep or move, and the
 * one-row-per-server result of a bulk action. Pure logic, no network.
 */

import type { GameServerDto } from "@alchemy/shared/api";
import { hasPermission, serverAccess } from "@alchemy/shared/permissions";
import {
	normalizeServerGroup,
	serverGroupKey,
} from "@alchemy/shared/server-groups";

import type { BulkOutcome, FleetAction } from "@/lib/dashboard-bulk";

/** The group filter value for "not in a group" (`?group=-`). */
export const NO_GROUP = "-";

export const NO_GROUP_LABEL = "Not in a group";

/** Whether a server passes the group filter ("" lets every server through). */
export function matchesGroupFilter(
	server: { group?: string | null },
	filter: string | undefined
): boolean {
	if (!filter) {
		return true;
	}
	if (filter === NO_GROUP) {
		return normalizeServerGroup(server.group) === null;
	}
	return serverGroupKey(server.group) === serverGroupKey(filter);
}

/** The group filter from the URL; undefined when it shows every group. */
export function parseGroupFilter(value: string | null): string | undefined {
	if (value === NO_GROUP) {
		return NO_GROUP;
	}
	return normalizeServerGroup(value) ?? undefined;
}

/** How many servers each group holds, by group key ("" for no group). */
export function groupCounts(
	servers: readonly { group?: string | null }[]
): Map<string, number> {
	const counts = new Map<string, number>();
	for (const server of servers) {
		const key = serverGroupKey(server.group);
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	return counts;
}

/** Label of the group filter button. */
export function groupFilterLabel(filter: string | undefined): string {
	if (!filter) {
		return "All groups";
	}
	return filter === NO_GROUP ? NO_GROUP_LABEL : filter;
}

/**
 * The section a server falls in when grouped by server group. Servers in
 * no group come last, whatever their sort.
 */
export function serverGroupSection(server: { group?: string | null }): {
	id: string;
	label: string;
	order: string;
} {
	const name = normalizeServerGroup(server.group);
	if (!name) {
		return { id: NO_GROUP, label: NO_GROUP_LABEL, order: "" };
	}
	return { id: serverGroupKey(name), label: name, order: name };
}

/** Move the "not in a group" section to the end. */
export function ungroupedLast<T extends { id: string }>(sections: T[]): T[] {
	const index = sections.findIndex((section) => section.id === NO_GROUP);
	if (index === -1 || index === sections.length - 1) {
		return sections;
	}
	const rest = sections.filter((_, i) => i !== index);
	return [...rest, sections[index] as T];
}

/** Statuses the server accepts a sleep request in (`services/power.ts`). */
const SLEEPABLE = new Set<GameServerDto["status"]>([
	"active",
	"error",
	"installing",
	"unreachable",
]);

/** Whether the caller may put the server to sleep right now. */
export function canSleep(
	server: Pick<GameServerDto, "access" | "status">
): boolean {
	return (
		SLEEPABLE.has(server.status) && hasPermission(serverAccess(server), "power")
	);
}

/** Whether the caller may change the server's group (same as renaming). */
export function canSetGroup(server: Pick<GameServerDto, "access">): boolean {
	return hasPermission(serverAccess(server), "settings");
}

/** The power actions plus sleep, for the bulk bar. */
export function withSleep(
	actions: readonly FleetAction[],
	server: Pick<GameServerDto, "access" | "status">
): FleetAction[] {
	return canSleep(server) ? [...actions, "sleep"] : [...actions];
}

export type BulkRowResult = "done" | "failed" | "skipped";

export interface BulkResultRow {
	detail: string | null;
	id: string;
	name: string;
	result: BulkRowResult;
}

export interface BulkResults {
	rows: BulkResultRow[];
	title: string;
}

/**
 * Every selected server with what happened to it: done, failed with the
 * reason, or skipped because the action did not apply to it.
 */
export function bulkResultRows<T extends { id: string; name: string }>(
	outcome: BulkOutcome<T>,
	skipped: readonly T[] = [],
	skippedReason = "Did not apply to this server right now"
): BulkResultRow[] {
	const rows: BulkResultRow[] = [];
	for (const entry of outcome.failed) {
		rows.push({
			detail: entry.error,
			id: entry.server.id,
			name: entry.server.name,
			result: "failed",
		});
	}
	for (const server of outcome.ok) {
		rows.push({
			detail: null,
			id: server.id,
			name: server.name,
			result: "done",
		});
	}
	for (const server of skipped) {
		rows.push({
			detail: skippedReason,
			id: server.id,
			name: server.name,
			result: "skipped",
		});
	}
	return rows;
}

/** "Moved 3 to Lobby", "Took 2 out of their group". */
export function moveTitle(group: string | null, count: number): string {
	const servers = `${count} server${count === 1 ? "" : "s"}`;
	return group
		? `Moved ${servers} to ${group}`
		: `Took ${servers} out of their group`;
}
