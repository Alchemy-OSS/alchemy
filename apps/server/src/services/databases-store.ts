import { isObjectIdString, toObjectId } from "@alchemy/db/ids";
import {
	ServerDatabase,
	type ServerDatabaseFields,
} from "@alchemy/db/models/server-database.model";
import {
	type DatabaseEngineId,
	DatabaseEngineSchema,
} from "@alchemy/shared/databases";

import {
	type DatabaseRecord,
	type DatabaseRecordStore,
	DuplicateDatabaseError,
} from "./databases";

const DUPLICATE_KEY = 11_000;

function toRecord(row: ServerDatabaseFields): DatabaseRecord | null {
	const engine = DatabaseEngineSchema.safeParse(row.engine);
	if (!engine.success) {
		return null;
	}
	return {
		createdAt: new Date(row.createdAt),
		createdBy: row.createdBy ?? null,
		engine: engine.data,
		id: row._id.toString(),
		name: row.name,
		outsideAccess: {
			allowList: [...(row.outsideAccess?.allowList ?? [])],
			enabled: row.outsideAccess?.enabled ?? false,
		},
		serverId: row.serverId.toString(),
		user: row.user,
	};
}

/** Database records in MongoDB (`server_database`). No password is stored. */
export const mongoDatabaseStore: DatabaseRecordStore = {
	countForEngine: (serverId: string, engine: DatabaseEngineId) =>
		ServerDatabase.countDocuments({
			engine,
			serverId: toObjectId(serverId),
		}).exec(),
	create: async (input) => {
		try {
			const created = await ServerDatabase.create({
				createdBy: input.createdBy,
				engine: input.engine,
				name: input.name,
				serverId: toObjectId(input.serverId),
				user: input.user,
			});
			const record = toRecord(created.toObject());
			if (!record) {
				throw new Error("Stored database has an unknown engine");
			}
			return record;
		} catch (error) {
			if ((error as { code?: unknown } | null)?.code === DUPLICATE_KEY) {
				throw new DuplicateDatabaseError();
			}
			throw error;
		}
	},
	delete: async (serverId, id) => {
		if (!isObjectIdString(id)) {
			return;
		}
		await ServerDatabase.deleteOne({
			_id: toObjectId(id),
			serverId: toObjectId(serverId),
		}).exec();
	},
	get: async (serverId, id) => {
		if (!isObjectIdString(id)) {
			return null;
		}
		const row = await ServerDatabase.findOne({
			_id: toObjectId(id),
			serverId: toObjectId(serverId),
		})
			.lean<ServerDatabaseFields>()
			.exec();
		return row ? toRecord(row) : null;
	},
	list: async (serverId) => {
		const rows = await ServerDatabase.find({ serverId: toObjectId(serverId) })
			.sort({ createdAt: 1 })
			.lean<ServerDatabaseFields[]>()
			.exec();
		return rows.flatMap((row) => {
			const record = toRecord(row);
			return record ? [record] : [];
		});
	},
	setOutsideAccess: async (serverId, engine, outsideAccess) => {
		await ServerDatabase.updateMany(
			{ engine, serverId: toObjectId(serverId) },
			{
				$set: {
					outsideAccess: {
						allowList: [...outsideAccess.allowList],
						enabled: outsideAccess.enabled,
					},
				},
			}
		).exec();
	},
};
