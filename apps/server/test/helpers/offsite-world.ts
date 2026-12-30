import {
	BackupRecord,
	type BackupRecordFields,
} from "@alchemy/db/models/backup-record.model";
import type {
	BackupS3Config,
	BackupsResponse,
} from "@alchemy/shared/backups-offsite";
import type { Backup } from "@alchemy/shared/protocol";

import { createGameServer, createTestApp, createUser } from "./app";
import { FakeAgent } from "./fake-agent";

/**
 * A server on plan `spark` (three offsite places, seven days) with a scripted
 * agent whose list of backups the test changes, and a bucket (`S3Stub`).
 */

/** The archive of every backup of {@link readyBackup}. */
export const ARCHIVE = new Uint8Array([1, 2, 3, 4]);

/** A ready backup as the agent reports it. */
export function readyBackup(id: string, fields: Partial<Backup> = {}): Backup {
	return {
		createdAt: Date.now(),
		id,
		name: "Nightly",
		sizeBytes: ARCHIVE.byteLength,
		status: "ready",
		...fields,
	};
}

/** `backup.upload` as the agent does it: every part goes to its signed URL. */
export async function uploadArchive(raw: unknown) {
	const { parts } = raw as { parts: { partNumber: number; url: string }[] };
	const sent: { etag: string; partNumber: number }[] = [];
	for (const { partNumber, url } of parts) {
		const response = await fetch(url, { body: ARCHIVE, method: "PUT" });
		sent.push({ etag: response.headers.get("etag") ?? "", partNumber });
	}
	return { parts: sent, sizeBytes: ARCHIVE.byteLength };
}

export async function offsiteWorld(backupS3: BackupS3Config) {
	const { deps, request } = createTestApp({ config: { backupS3 } });
	const owner = await createUser("owner");
	const server = await createGameServer(owner.id, { planId: "spark" });
	const id = server._id.toString();
	const path = `/api/servers/${id}/backups`;
	/** What the agent has on its disk. */
	const onAgent = new Map<string, Backup>();
	const agent = new FakeAgent(deps.hub, id, {
		features: ["offsite-backups"],
		handlers: {
			"backup.delete": (raw) => {
				onAgent.delete((raw as { id: string }).id);
				return { ok: true };
			},
			"backup.fetch": (raw) => {
				const fetched = readyBackup((raw as { id: string }).id);
				onAgent.set(fetched.id, fetched);
				return fetched;
			},
			"backup.list": () => ({ backups: [...onAgent.values()] }),
			"backup.restore": () => ({ ok: true }),
			"backup.upload": uploadArchive,
		},
	});
	const keyOf = (backupId: string) => `game-backups/${id}/${backupId}.tar.gz`;
	return {
		agent,
		/** The params of every call of this method. */
		called: (method: string) =>
			agent.calls
				.filter((call) => call.method === method)
				.map((call) => call.params as Record<string, unknown>),
		deps,
		id,
		keyOf,
		list: async () => {
			const response = await request(owner, "GET", path);
			return (await response.json()) as BackupsResponse;
		},
		onAgent,
		owner,
		path,
		read: (backupId: string) =>
			BackupRecord.findOne({ backupId, serverId: server._id }).lean().exec(),
		/** Writes a record as an earlier run of the API left it. */
		record: async (
			backupId: string,
			fields: Partial<BackupRecordFields> = {}
		) => {
			await BackupRecord.create({
				backupId,
				name: "Nightly",
				serverId: server._id,
				sizeBytes: ARCHIVE.byteLength,
				...fields,
			});
		},
		request,
		server,
	};
}
