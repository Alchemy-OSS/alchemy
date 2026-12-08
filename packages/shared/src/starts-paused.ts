/**
 * The pause switch for starts (`SERVER_STARTS_PAUSED=1` on the API). While
 * it is on, every request that would start a game answers HTTP 503 with
 * this code and this text; stop, hibernate, delete, files and backups keep
 * working and running servers keep running. Clients learn the state from
 * `CatalogResponse.features.startsPaused` and show the text in place of
 * their Start, Create and Wake controls.
 */

/** `error.code` of a refused start. */
export const STARTS_PAUSED_CODE = "starts_paused";

/** `error.message` of a refused start, and the text clients show. */
export const STARTS_PAUSED_MESSAGE =
	"Starting new servers is paused for maintenance";

/** HTTP status of a refused start. */
export const STARTS_PAUSED_STATUS = 503;

/** Whether an `ApiError` body (or anything shaped like it) is a refused start. */
export function isStartsPausedError(body: unknown): boolean {
	if (typeof body !== "object" || body === null) {
		return false;
	}
	const { error } = body as { error?: { code?: unknown } | null };
	return error?.code === STARTS_PAUSED_CODE;
}
