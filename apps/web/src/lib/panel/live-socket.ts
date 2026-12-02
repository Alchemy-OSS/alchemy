import type { GameServerDto } from "@alchemy/shared/api";

/**
 * Whether the panel's live socket may connect. It opens together with the
 * server request instead of one round trip after it: the socket's own
 * upgrade checks the session and the access, and its first frame carries
 * the server and the console scrollback, so a hard load of the Console tab
 * shows lines one round trip sooner. It stays closed once the server
 * request failed for good (401, 403, 404) or the server is deleted.
 */
export function panelSocketEnabled(
	server: Pick<GameServerDto, "status"> | undefined,
	fatalStatus: number | null
): boolean {
	return fatalStatus === null && server?.status !== "deleted";
}
