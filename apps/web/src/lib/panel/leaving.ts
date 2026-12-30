/**
 * Servers the user is leaving in this browser tab. The API tells every open
 * panel of a member that the access is gone, also when they leave by
 * themselves: the panel then does not say "Your access was removed" (#261).
 */
const leaving = new Set<string>();

/** The user asked to leave the server. */
export function startLeaving(serverId: string): void {
	leaving.add(serverId);
}

/** The leave is over (done, failed or access is back); whether one was going on. */
export function endLeaving(serverId: string): boolean {
	return leaving.delete(serverId);
}
