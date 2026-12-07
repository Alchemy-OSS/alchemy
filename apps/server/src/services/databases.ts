import { randomBytes } from "node:crypto";
import type { AgentFeature } from "@alchemy/shared/agent-features";
import type { ServerStatus } from "@alchemy/shared/api";
import { databaseConnection } from "@alchemy/shared/database-snippets";
import {
	type CreateDatabaseInput,
	checkAllowList,
	DATABASE_ENGINE_INFO,
	DATABASE_ENGINES,
	DATABASE_PASSWORD_BYTES,
	type DatabaseDto,
	type DatabaseEngineDto,
	type DatabaseEngineId,
	type DatabaseErrorCode,
	type DatabaseLimits,
	type DatabaseOutsideAccess,
	type DatabaseResponse,
	type DatabaseSecretResponse,
	type DatabasesResponse,
	databaseLimits,
	databaseUserFor,
	type LoadDatabaseDumpInput,
	REDIS_DATABASE_NAME,
	type UpdateDatabaseInput,
} from "@alchemy/shared/databases";
import type { RpcMethod, RpcParams, RpcResult } from "@alchemy/shared/protocol";

import { ApiHttpError, notFound } from "../lib/errors";
import type { Logger } from "../lib/logger";
import { FeatureMissingError, RpcError } from "../tunnel/rpc";
import type { ActivityInput } from "./activity";
import type { DatabasesBilling } from "./databases-billing";

/** A stored database. It has no password field: none is ever stored. */
export interface DatabaseRecord {
	createdAt: Date;
	createdBy: string | null;
	engine: DatabaseEngineId;
	id: string;
	name: string;
	outsideAccess: DatabaseOutsideAccess;
	serverId: string;
	user: string;
}

/** Thrown by a store when the name is taken on that engine of that server. */
export class DuplicateDatabaseError extends Error {
	constructor() {
		super("A database with this name already exists");
		this.name = "DuplicateDatabaseError";
	}
}

/** Where database records live (MongoDB; in memory in tests). */
export interface DatabaseRecordStore {
	countForEngine: (
		serverId: string,
		engine: DatabaseEngineId
	) => Promise<number>;
	/** Throws {@link DuplicateDatabaseError} when the name is taken. */
	create: (input: {
		createdBy: string | null;
		engine: DatabaseEngineId;
		name: string;
		serverId: string;
		user: string;
	}) => Promise<DatabaseRecord>;
	delete: (serverId: string, id: string) => Promise<void>;
	get: (serverId: string, id: string) => Promise<DatabaseRecord | null>;
	list: (serverId: string) => Promise<DatabaseRecord[]>;
	/** Outside access is a switch per engine: every record of it is updated. */
	setOutsideAccess: (
		serverId: string,
		engine: DatabaseEngineId,
		outsideAccess: DatabaseOutsideAccess
	) => Promise<void>;
}

/** The part of the tunnel hub the service needs. */
export interface DatabaseAgent {
	call: <M extends RpcMethod>(
		serverId: string,
		method: M,
		params: RpcParams<M>
	) => Promise<RpcResult<M>>;
	hasFeature: (serverId: string, feature: AgentFeature) => boolean;
	isConnected: (serverId: string) => boolean;
}

/**
 * Publishes an engine's port to the listed sources. Not built in this
 * version: the default says it is unavailable, so the switch is refused.
 * An implementation must make the engine require encrypted connections
 * and admit only the allow-list at the cloud firewall before it answers
 * `available: true`.
 */
export interface OutsideAccessPort {
	apply: (
		serverId: string,
		engine: DatabaseEngineId,
		outsideAccess: DatabaseOutsideAccess
	) => Promise<void>;
	/** Encryption and the firewall rule are both in place for this engine. */
	available: (engine: DatabaseEngineId) => boolean;
}

export const OUTSIDE_ACCESS_NOT_BUILT: OutsideAccessPort = {
	apply: () => Promise.resolve(),
	available: () => false,
};

/** The server a request is about (from the loaded server document). */
export interface DatabaseServerRef {
	id: string;
	status: ServerStatus;
	/** A trial server: add-ons are never offered on one. */
	trial: boolean;
}

export interface DatabaseServiceDeps {
	activity: (input: ActivityInput) => Promise<void>;
	agent: DatabaseAgent;
	billing: () => DatabasesBilling;
	/** Makes a password (default: `crypto.randomBytes`, URL safe base64). */
	generatePassword?: () => string;
	limits?: DatabaseLimits;
	log: Logger;
	outsideAccess?: OutsideAccessPort;
	/** The platform runs the local provisioner: engines are simulated. */
	simulated: boolean;
	store: DatabaseRecordStore;
}

/** While a server is in one of these states its databases sleep with it. */
const ASLEEP: ReadonlySet<ServerStatus> = new Set<ServerStatus>([
	"hibernating",
	"hibernated",
	"waking",
]);

const REFUSAL_STATUS: Record<DatabaseErrorCode, 400 | 409> = {
	addon_unavailable: 409,
	agent_too_old: 409,
	confirmation_required: 400,
	dump_missing: 409,
	engine_unavailable: 409,
	limit_reached: 409,
	outside_access_unavailable: 409,
	range_too_wide: 400,
	server_asleep: 409,
};

/** A refusal with one of the stable codes of `DATABASE_ERROR_CODES`. */
export function databaseRefusal(
	code: DatabaseErrorCode,
	message: string
): ApiHttpError {
	return new ApiHttpError(REFUSAL_STATUS[code], code, message);
}

/** A new database password: random bytes, URL safe base64 (32 characters). */
export function generateDatabasePassword(): string {
	return randomBytes(DATABASE_PASSWORD_BYTES).toString("base64url");
}

function toDto(record: DatabaseRecord, dumpAt?: number | null): DatabaseDto {
	const info = DATABASE_ENGINE_INFO[record.engine];
	return {
		createdAt: record.createdAt.toISOString(),
		...(dumpAt === undefined
			? {}
			: { dumpAt: dumpAt === null ? null : new Date(dumpAt).toISOString() }),
		engine: record.engine,
		host: info.host,
		id: record.id,
		name: record.name,
		outsideAccess: {
			allowList: [...record.outsideAccess.allowList],
			enabled: record.outsideAccess.enabled,
		},
		port: info.port,
		user: record.user,
	};
}

/**
 * Databases of game servers: records on the control plane, the engine on
 * the server's own VM through the agent.
 *
 * Passwords: made here, sent once to the agent, returned once to the
 * caller (create and rotate), and kept nowhere on the control plane. No
 * log line and no activity entry of this service takes a password as an
 * argument.
 */
export class DatabaseService {
	private readonly deps: DatabaseServiceDeps;
	private readonly limits: DatabaseLimits;
	private readonly outside: OutsideAccessPort;

	constructor(deps: DatabaseServiceDeps) {
		this.deps = deps;
		this.limits = deps.limits ?? databaseLimits();
		this.outside = deps.outsideAccess ?? OUTSIDE_ACCESS_NOT_BUILT;
	}

	private isAsleep(server: DatabaseServerRef): boolean {
		return ASLEEP.has(server.status);
	}

	/** Refuse unless the server is awake and its agent can run databases. */
	private assertAgentReady(server: DatabaseServerRef): void {
		if (this.isAsleep(server)) {
			throw databaseRefusal(
				"server_asleep",
				"The server is asleep, and its databases sleep with it. Wake the server first."
			);
		}
		if (!this.deps.agent.isConnected(server.id)) {
			throw new RpcError("agent_offline", "Agent is not connected");
		}
		if (!this.deps.agent.hasFeature(server.id, "databases")) {
			throw databaseRefusal(
				"agent_too_old",
				"Redeploy the server to update its agent, then try again"
			);
		}
	}

	/** Call the agent; an engine it cannot run becomes `engine_unavailable`. */
	private async callAgent<M extends RpcMethod>(
		server: DatabaseServerRef,
		method: M,
		params: RpcParams<M>
	): Promise<RpcResult<M>> {
		try {
			return await this.deps.agent.call(server.id, method, params);
		} catch (error) {
			if (error instanceof FeatureMissingError) {
				throw databaseRefusal(
					"agent_too_old",
					"Redeploy the server to update its agent, then try again"
				);
			}
			if (error instanceof RpcError && error.code === "unsupported") {
				throw databaseRefusal(
					"engine_unavailable",
					"This server cannot run this database engine"
				);
			}
			throw error;
		}
	}

	private async record(
		server: DatabaseServerRef,
		id: string
	): Promise<DatabaseRecord> {
		const record = await this.deps.store.get(server.id, id);
		if (!record) {
			throw notFound("Database not found");
		}
		return record;
	}

	private engines(records: readonly DatabaseRecord[]): DatabaseEngineDto[] {
		return DATABASE_ENGINES.map((engine) => ({
			addonId: DATABASE_ENGINE_INFO[engine].addonId,
			engine,
			label: DATABASE_ENGINE_INFO[engine].label,
			limit: this.limits.engines[engine].maxDatabases,
			memoryMb: this.limits.engines[engine].memoryMb,
			used: records.filter((record) => record.engine === engine).length,
		}));
	}

	/** Dump times from the agent, when the server is awake and able. */
	private async dumpTimes(
		server: DatabaseServerRef
	): Promise<Map<string, number | null> | null> {
		if (
			this.isAsleep(server) ||
			!this.deps.agent.isConnected(server.id) ||
			!this.deps.agent.hasFeature(server.id, "databases")
		) {
			return null;
		}
		try {
			const listed = await this.deps.agent.call(server.id, "database.list", {});
			const times = new Map<string, number | null>();
			for (const engine of listed.engines) {
				for (const database of engine.databases) {
					times.set(`${engine.engine}/${database.name}`, database.dumpAt);
				}
			}
			return times;
		} catch {
			// The list still answers from the records.
			return null;
		}
	}

	async list(server: DatabaseServerRef): Promise<DatabasesResponse> {
		const records = await this.deps.store.list(server.id);
		const times = records.length > 0 ? await this.dumpTimes(server) : null;
		return {
			asleep: this.isAsleep(server),
			databases: records.map((record) =>
				toDto(
					record,
					times
						? (times.get(`${record.engine}/${record.name}`) ?? null)
						: undefined
				)
			),
			engines: this.engines(records),
			outsideAccessAvailable: DATABASE_ENGINES.some((engine) =>
				this.outside.available(engine)
			),
			simulated: this.deps.simulated,
		};
	}

	async get(server: DatabaseServerRef, id: string): Promise<DatabaseResponse> {
		return {
			database: toDto(await this.record(server, id)),
			simulated: this.deps.simulated,
		};
	}

	/**
	 * Create a database and its user. The answer carries the password; it
	 * is the only time it can be read.
	 */
	async create(
		server: DatabaseServerRef,
		input: CreateDatabaseInput,
		userId: string
	): Promise<DatabaseSecretResponse> {
		const { engine } = input;
		const info = DATABASE_ENGINE_INFO[engine];
		const billing = this.deps.billing();
		if (server.trial) {
			throw databaseRefusal(
				"addon_unavailable",
				"Add-ons are not offered on this server"
			);
		}
		// Nothing is charged without the payment port, so a real engine is
		// never handed out then. A simulated preview starts nothing real.
		if (!(billing.connected || this.deps.simulated)) {
			throw databaseRefusal(
				"addon_unavailable",
				"Databases are not offered on this platform"
			);
		}
		this.assertAgentReady(server);
		const name = info.namedDatabases ? (input.name ?? "") : REDIS_DATABASE_NAME;
		const used = await this.deps.store.countForEngine(server.id, engine);
		const { maxDatabases, memoryMb } = this.limits.engines[engine];
		if (used >= maxDatabases) {
			throw databaseRefusal(
				"limit_reached",
				info.namedDatabases
					? `This server already has ${maxDatabases} ${info.label} databases, the most it can hold`
					: `This server already has ${info.label}`
			);
		}
		const user = databaseUserFor(engine, name);
		const change = { addonId: info.addonId, serverId: server.id, userId };
		let record: DatabaseRecord;
		try {
			record = await this.deps.store.create({
				createdBy: userId,
				engine,
				name,
				serverId: server.id,
				user,
			});
		} catch (error) {
			if (error instanceof DuplicateDatabaseError) {
				throw new ApiHttpError(409, "already_exists", error.message);
			}
			throw error;
		}
		const password = (this.deps.generatePassword ?? generateDatabasePassword)();
		let simulated: boolean;
		try {
			if (used === 0) {
				await billing.engineOn(change);
			}
			const result = await this.callAgent(server, "database.create", {
				engine,
				memoryMb,
				name,
				password,
				user,
			});
			simulated = result.simulated;
		} catch (error) {
			// Nothing was created: remove the record and stop the charge.
			await this.deps.store.delete(server.id, record.id);
			if (used === 0) {
				await billing.engineOff(change).catch(() => undefined);
			}
			throw error;
		}
		this.deps.log.info("database created", {
			databaseId: record.id,
			engine,
			name,
			serverId: server.id,
		});
		await this.deps.activity({
			message: `${info.label} database "${name}" created`,
			metadata: { databaseId: record.id, engine, name },
			serverId: server.id,
			type: "database.created",
			userId,
		});
		return {
			connection: databaseConnection(record),
			database: toDto(record),
			password,
			simulated,
		};
	}

	/**
	 * Give the database's user a new password. The old one stops working at
	 * once; the new one is in the answer and nowhere else.
	 */
	async rotatePassword(
		server: DatabaseServerRef,
		id: string,
		userId: string
	): Promise<DatabaseSecretResponse> {
		const record = await this.record(server, id);
		this.assertAgentReady(server);
		const password = (this.deps.generatePassword ?? generateDatabasePassword)();
		const result = await this.callAgent(server, "database.setPassword", {
			engine: record.engine,
			name: record.name,
			password,
		});
		this.deps.log.info("database password rotated", {
			databaseId: record.id,
			engine: record.engine,
			name: record.name,
			serverId: server.id,
		});
		await this.deps.activity({
			message: `Password of ${DATABASE_ENGINE_INFO[record.engine].label} database "${record.name}" changed`,
			metadata: {
				databaseId: record.id,
				engine: record.engine,
				name: record.name,
			},
			serverId: server.id,
			type: "database.password_rotated",
			userId,
		});
		return {
			connection: databaseConnection(record),
			database: toDto(record),
			password,
			simulated: result.simulated,
		};
	}

	/** Drop a database and its user. The last one of an engine removes the engine. */
	async remove(
		server: DatabaseServerRef,
		id: string,
		userId: string
	): Promise<{ engineRemoved: boolean; ok: true }> {
		const record = await this.record(server, id);
		this.assertAgentReady(server);
		let engineRemoved = false;
		try {
			const result = await this.callAgent(server, "database.delete", {
				engine: record.engine,
				name: record.name,
			});
			({ engineRemoved } = result);
		} catch (error) {
			// Already gone on the server: only the record is left to remove.
			if (!(error instanceof RpcError && error.code === "not_found")) {
				throw error;
			}
		}
		await this.deps.store.delete(server.id, record.id);
		const left = await this.deps.store.countForEngine(server.id, record.engine);
		if (left === 0) {
			await this.deps
				.billing()
				.engineOff({
					addonId: DATABASE_ENGINE_INFO[record.engine].addonId,
					serverId: server.id,
					userId,
				})
				.catch((error: unknown) =>
					this.deps.log.error("could not stop the database add-on charge", {
						engine: record.engine,
						error: error instanceof Error ? error.message : String(error),
						serverId: server.id,
					})
				);
		}
		this.deps.log.info("database deleted", {
			databaseId: record.id,
			engine: record.engine,
			engineRemoved: engineRemoved || left === 0,
			name: record.name,
			serverId: server.id,
		});
		await this.deps.activity({
			message: `${DATABASE_ENGINE_INFO[record.engine].label} database "${record.name}" deleted`,
			metadata: {
				databaseId: record.id,
				engine: record.engine,
				name: record.name,
			},
			serverId: server.id,
			type: "database.deleted",
			userId,
		});
		return { engineRemoved: engineRemoved || left === 0, ok: true };
	}

	/**
	 * Outside access of the database's engine. The allow-list is checked
	 * first (wide ranges are refused whatever the switch says); turning the
	 * switch on is refused until the engine requires encrypted connections
	 * and the firewall admits only the allow-list.
	 */
	async update(
		server: DatabaseServerRef,
		id: string,
		input: UpdateDatabaseInput,
		userId: string
	): Promise<DatabaseResponse> {
		const record = await this.record(server, id);
		const checked = checkAllowList(
			input.outsideAccess.allowList,
			this.limits.outsideAccess
		);
		if (!checked.ok) {
			if (checked.reason === "too_wide") {
				throw databaseRefusal(
					"range_too_wide",
					`"${checked.entry}" is too wide. Use single addresses or ranges no wider than /${this.limits.outsideAccess.minIpv4PrefixBits} (IPv4) or /${this.limits.outsideAccess.minIpv6PrefixBits} (IPv6).`
				);
			}
			throw new ApiHttpError(
				400,
				"bad_request",
				checked.reason === "too_many"
					? `The allow-list holds at most ${this.limits.outsideAccess.maxAllowListEntries} entries`
					: `"${checked.entry}" is not an IP address or range`
			);
		}
		const { enabled } = input.outsideAccess;
		if (enabled) {
			if (!this.outside.available(record.engine)) {
				throw databaseRefusal(
					"outside_access_unavailable",
					"Outside access is not offered on this platform. The database can be reached from the game server only."
				);
			}
			if (checked.allowList.length === 0) {
				throw new ApiHttpError(
					400,
					"bad_request",
					"Add at least one address to the allow-list before turning outside access on"
				);
			}
			this.assertAgentReady(server);
		}
		const outsideAccess = { allowList: checked.allowList, enabled };
		if (enabled || record.outsideAccess.enabled) {
			await this.outside.apply(server.id, record.engine, outsideAccess);
		}
		await this.deps.store.setOutsideAccess(
			server.id,
			record.engine,
			outsideAccess
		);
		await this.deps.activity({
			message: `Outside access of ${DATABASE_ENGINE_INFO[record.engine].label} ${enabled ? "turned on" : "updated (off)"}`,
			metadata: {
				allowList: outsideAccess.allowList,
				enabled,
				engine: record.engine,
			},
			serverId: server.id,
			type: "database.outside_access",
			userId,
		});
		return {
			database: toDto({ ...record, outsideAccess }),
			simulated: this.deps.simulated,
		};
	}

	/**
	 * Load the dump found on the server's disk (written before the backup
	 * that was restored) over the live database. Replaces newer data, so the
	 * caller must type the database name.
	 */
	async loadDump(
		server: DatabaseServerRef,
		id: string,
		input: LoadDatabaseDumpInput,
		userId: string
	): Promise<{ ok: true }> {
		const record = await this.record(server, id);
		if (input.confirm !== record.name) {
			throw databaseRefusal(
				"confirmation_required",
				"Type the database name to confirm. Loading a dump replaces the data the database holds now."
			);
		}
		this.assertAgentReady(server);
		try {
			await this.callAgent(server, "database.loadDump", {
				engine: record.engine,
				name: record.name,
			});
		} catch (error) {
			if (error instanceof RpcError && error.code === "not_found") {
				throw databaseRefusal(
					"dump_missing",
					"There is no dump of this database on the server. Restore a backup that was made after the database was created."
				);
			}
			throw error;
		}
		await this.deps.activity({
			message: `Dump loaded into ${DATABASE_ENGINE_INFO[record.engine].label} database "${record.name}"`,
			metadata: {
				databaseId: record.id,
				engine: record.engine,
				name: record.name,
			},
			serverId: server.id,
			type: "database.dump_loaded",
			userId,
		});
		return { ok: true };
	}
}
