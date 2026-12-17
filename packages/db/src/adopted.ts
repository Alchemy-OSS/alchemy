/**
 * Adopted servers: machines Alchemy did not create, whose agent was
 * installed by hand (`GameServerFields.adopted`). Alchemy shows them and
 * runs console, power, files and backups through the agent, but never
 * bills, meters, suspends, hibernates, wakes, redeploys or deletes them.
 *
 * In a Mongo filter, `{ adopted: null }` matches the servers that are not
 * adopted (null or absent), like `{ complimentary: null }`.
 */

/** Whether a server record is adopted. */
export function isAdopted(
	server: { adopted?: unknown } | null | undefined
): boolean {
	return Boolean(server?.adopted);
}
