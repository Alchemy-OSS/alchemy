import { z } from "zod";

/**
 * Server groups: a short label per server ("Lobby", "Survival") that the
 * dashboard filters and groups by. A group is not a record of its own: it
 * exists while at least one server carries its label, so group names are
 * scoped to the servers of one owner. Names compare without case, so
 * "Lobby" and "lobby" are the same group.
 */

export const SERVER_GROUP_MAX_CHARS = 32;

// biome-ignore lint/suspicious/noControlCharactersInRegex: the point is to refuse control characters
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/**
 * `group` in `PATCH /api/servers/:id`: a name, or null (or an empty string)
 * to take the server out of its group.
 */
export const ServerGroupInputSchema = z
	.string()
	.trim()
	.max(SERVER_GROUP_MAX_CHARS)
	.refine((value) => !CONTROL_CHARS.test(value), {
		message: "Use letters, numbers, spaces and punctuation only",
	})
	.nullable();

/** Trimmed, inner spaces collapsed; null for no group. */
export function normalizeServerGroup(
	value: string | null | undefined
): string | null {
	if (typeof value !== "string") {
		return null;
	}
	const name = value.replace(/\s+/g, " ").trim();
	return name ? name.slice(0, SERVER_GROUP_MAX_CHARS) : null;
}

/** The key two group names share when they are the same group. */
export function serverGroupKey(value: string | null | undefined): string {
	return normalizeServerGroup(value)?.toLocaleLowerCase("en") ?? "";
}

const NAME_ORDER = new Intl.Collator("en", {
	numeric: true,
	sensitivity: "base",
});

/**
 * Every group name in use, once each (first spelling wins), in the order
 * people read them ("Group 2" before "Group 10").
 */
export function serverGroupNames(
	servers: readonly { group?: string | null }[]
): string[] {
	const names = new Map<string, string>();
	for (const server of servers) {
		const name = normalizeServerGroup(server.group);
		if (name) {
			const key = serverGroupKey(name);
			if (!names.has(key)) {
				names.set(key, name);
			}
		}
	}
	return [...names.values()].sort((a, b) => NAME_ORDER.compare(a, b));
}

/**
 * The name to store for `wanted`: an existing group with the same name in
 * another case keeps its spelling, so one group never splits in two.
 */
export function resolveServerGroup(
	wanted: string | null | undefined,
	existing: readonly string[]
): string | null {
	const name = normalizeServerGroup(wanted);
	if (!name) {
		return null;
	}
	const key = serverGroupKey(name);
	return existing.find((entry) => serverGroupKey(entry) === key) ?? name;
}
