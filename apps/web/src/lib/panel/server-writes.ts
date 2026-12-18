/**
 * Mutation keys of the writes several components can send for one server
 * (panel header, state screens, notices, command menu). A button checks
 * `useIsMutating({ mutationKey })` so a write another component started
 * disables it too, and the command menu skips a write that is in flight.
 */
export type ServerWrite = "hibernate" | "power" | "redeploy" | "wake";

export const serverWriteKey = (serverId: string, write: ServerWrite) =>
	["server", serverId, write] as const;

/** Lets the Backups tab and the command menu see that a backup is being started. */
export const createBackupKey = (serverId: string) =>
	["backup-create", serverId] as const;
