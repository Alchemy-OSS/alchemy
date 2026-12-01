import { normalizeServerGroup } from "@alchemy/shared/server-groups";

/**
 * Server groups in `PATCH /api/servers/:id`: the label to store, or
 * undefined when the request leaves it as it is. The label lives on the
 * server itself, so it follows the server's owner and needs `settings`,
 * the same as renaming.
 */
export function planServerGroup(
	current: string | null | undefined,
	wanted: string | null | undefined
): string | null | undefined {
	if (wanted === undefined) {
		return undefined;
	}
	const next = normalizeServerGroup(wanted);
	return next === normalizeServerGroup(current) ? undefined : next;
}
