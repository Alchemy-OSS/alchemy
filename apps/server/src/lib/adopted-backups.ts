import { isAdopted } from "@alchemy/db/adopted";
import type { RpcMethod } from "@alchemy/shared/protocol";
import { type ApiHttpError, conflict } from "./errors";

/**
 * Backups of an adopted server (#88, #89). Its agent leaves the files named
 * in `AGENT_HIDDEN_NAMES` out of every backup and reports since when that
 * list applies (`hello.hiddenNamesSince`). Without a list, or from an older
 * agent that does not report one, nothing says what a backup would hold, so
 * the control plane makes, copies and restores none. Servers Alchemy created
 * are never affected, whatever their agent reports.
 */

/** Why an adopted server gets no backups. */
export type BackupsBlock = "agent_outdated" | "no_protected_names";

const BLOCK_MESSAGES: Record<BackupsBlock, string> = {
	agent_outdated:
		"Update the agent on this adopted server to use backups: this version does not report its protected file names",
	no_protected_names:
		"Set AGENT_HIDDEN_NAMES on this adopted server to use backups: its agent has no protected file names",
};

/** Error code of a refused backup. */
export const BACKUPS_BLOCKED_CODE = "backups_blocked";

/** Agent RPCs that make, move or put back a backup archive. */
const BACKUP_DATA_METHODS: ReadonlySet<RpcMethod> = new Set<RpcMethod>([
	"backup.create",
	"backup.fetch",
	"backup.restore",
	"backup.upload",
]);

interface BackupServer {
	adopted?: unknown;
	agent?: { hiddenNamesSince?: number | null } | null;
}

/** Why `server` gets no backups after its agent reported `since`, or null. */
export function backupsBlockOf(
	server: Pick<BackupServer, "adopted">,
	since: number | null | undefined
): BackupsBlock | null {
	if (!isAdopted(server) || typeof since === "number") {
		return null;
	}
	return since === null ? "no_protected_names" : "agent_outdated";
}

const blocked = (block: BackupsBlock): ApiHttpError =>
	conflict(BLOCK_MESSAGES[block], BACKUPS_BLOCKED_CODE);

/** The tunnel's refusal of `method` on a connection with `block`, or null. */
export function backupRpcRefusal(
	method: RpcMethod,
	block: BackupsBlock | null | undefined
): ApiHttpError | null {
	return block && BACKUP_DATA_METHODS.has(method) ? blocked(block) : null;
}

/**
 * 409 `backups_blocked` before any work starts. A server whose agent never
 * connected passes: the tunnel answers that it is offline.
 */
export function assertBackupsAllowed(server: BackupServer): void {
	const block = server.agent
		? backupsBlockOf(server, server.agent.hiddenNamesSince)
		: null;
	if (block) {
		throw blocked(block);
	}
}

/**
 * 409 `backups_blocked` for a download of an offsite copy the agent did not
 * check against today's list: one uploaded before the list applied.
 */
export function assertCopyChecked(
	server: BackupServer,
	uploadedAt: Date | null | undefined
): void {
	const since = server.agent?.hiddenNamesSince;
	const block = backupsBlockOf(server, since);
	if (block) {
		throw blocked(block);
	}
	if (
		isAdopted(server) &&
		uploadedAt &&
		typeof since === "number" &&
		uploadedAt.getTime() < since
	) {
		throw conflict(
			"This offsite copy is older than the protected file names of this server. Create a new backup and delete this one",
			BACKUPS_BLOCKED_CODE
		);
	}
}
