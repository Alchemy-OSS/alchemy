import { toApiHttpError } from "../../src/lib/errors";
import type { Logger } from "../../src/lib/logger";
import type { ActivityInput } from "../../src/services/activity";
import {
	type DatabaseAgent,
	type DatabaseRecord,
	type DatabaseRecordStore,
	type DatabaseServerRef,
	DatabaseService,
	type DatabaseServiceDeps,
	DuplicateDatabaseError,
} from "../../src/services/databases";
import type {
	DatabasesBilling,
	DatabasesBillingChange,
} from "../../src/services/databases-billing";

/** Fakes for the database service tests: an in-memory record store, a scripted agent, billing that records its calls, and the service built on them. */

export const SERVER: DatabaseServerRef = {
	id: "64f000000000000000000011",
	status: "active",
	trial: false,
};
export const USER = "user-1";

/** Records in memory, with the unique name rule of the real collection. */
export function memoryStore() {
	const rows: DatabaseRecord[] = [];
	let next = 1;
	const store: DatabaseRecordStore = {
		countForEngine: (serverId, engine) =>
			Promise.resolve(
				rows.filter((row) => row.serverId === serverId && row.engine === engine)
					.length
			),
		create: (input) => {
			if (
				rows.some(
					(row) =>
						row.serverId === input.serverId &&
						row.engine === input.engine &&
						row.name === input.name
				)
			) {
				return Promise.reject(new DuplicateDatabaseError());
			}
			const record: DatabaseRecord = {
				...input,
				createdAt: new Date("2026-11-30T10:00:00.000Z"),
				id: `db${next}`,
				outsideAccess: { allowList: [], enabled: false },
			};
			next += 1;
			rows.push(record);
			return Promise.resolve(record);
		},
		delete: (serverId, id) => {
			const index = rows.findIndex(
				(row) => row.serverId === serverId && row.id === id
			);
			if (index !== -1) {
				rows.splice(index, 1);
			}
			return Promise.resolve();
		},
		get: (serverId, id) =>
			Promise.resolve(
				rows.find((row) => row.serverId === serverId && row.id === id) ?? null
			),
		list: (serverId) =>
			Promise.resolve(rows.filter((row) => row.serverId === serverId)),
		setOutsideAccess: (serverId, engine, outsideAccess) => {
			for (const row of rows) {
				if (row.serverId === serverId && row.engine === engine) {
					row.outsideAccess = outsideAccess;
				}
			}
			return Promise.resolve();
		},
	};
	return { rows, store };
}

export interface AgentCall {
	method: string;
	params: Record<string, unknown>;
}

/** A scripted agent: records calls and answers like the simulated driver. */
export function fakeAgent(
	options: {
		connected?: boolean;
		fail?: (call: AgentCall) => Error | undefined;
		features?: string[];
	} = {}
) {
	const calls: AgentCall[] = [];
	const engines = new Map<string, Set<string>>();
	const answer = (call: AgentCall): unknown => {
		const engine = String(call.params.engine);
		const name = String(call.params.name);
		const names = engines.get(engine) ?? new Set<string>();
		switch (call.method) {
			case "database.create":
				names.add(name);
				engines.set(engine, names);
				return { ok: true, simulated: false };
			case "database.delete": {
				names.delete(name);
				const engineRemoved = names.size === 0;
				if (engineRemoved) {
					engines.delete(engine);
				}
				return { engineRemoved, ok: true, simulated: false };
			}
			case "database.list":
				return {
					engines: [...engines].map(([id, set]) => ({
						databases: [...set].map((database) => ({
							createdAt: 1,
							dumpAt: 1_800_000_000_000,
							name: database,
							user: database,
						})),
						engine: id,
					})),
					simulated: false,
				};
			default:
				return { ok: true, simulated: false };
		}
	};
	const agent: DatabaseAgent = {
		call: ((_serverId: string, method: string, params: unknown) => {
			const call = { method, params: params as Record<string, unknown> };
			calls.push(call);
			const failure = options.fail?.(call);
			return failure ? Promise.reject(failure) : Promise.resolve(answer(call));
		}) as DatabaseAgent["call"],
		hasFeature: (_serverId, feature) =>
			(options.features ?? ["databases"]).includes(feature),
		isConnected: () => options.connected ?? true,
	};
	return { agent, calls, engines };
}

export function recordingBilling(connected = true) {
	const events: [string, DatabasesBillingChange][] = [];
	const billing: DatabasesBilling = {
		connected,
		engineOff: (change) => {
			events.push(["off", change]);
			return Promise.resolve();
		},
		engineOn: (change) => {
			events.push(["on", change]);
			return Promise.resolve();
		},
	};
	return { billing, events };
}

export function harness(
	overrides: Partial<DatabaseServiceDeps> & {
		agentOptions?: Parameters<typeof fakeAgent>[0];
	} = {}
) {
	const { agentOptions, ...deps } = overrides;
	const { rows, store } = memoryStore();
	const fake = fakeAgent(agentOptions);
	const paid = recordingBilling();
	const activity: ActivityInput[] = [];
	const logs: unknown[][] = [];
	const logger = (level: string) => (message: string, fields?: unknown) => {
		logs.push([level, message, fields]);
	};
	const log: Logger = {
		debug: logger("debug"),
		error: logger("error"),
		info: logger("info"),
		warn: logger("warn"),
	};
	const service = new DatabaseService({
		activity: (input) => {
			activity.push(input);
			return Promise.resolve();
		},
		agent: fake.agent,
		billing: () => paid.billing,
		log,
		simulated: false,
		store,
		...deps,
	});
	return { ...fake, activity, billing: paid, logs, rows, service };
}

export async function refusal(promise: Promise<unknown>): Promise<{
	code: string;
	status: number;
}> {
	try {
		await promise;
	} catch (error) {
		const http = toApiHttpError(error);
		return { code: http.code, status: http.status };
	}
	return { code: "resolved", status: 200 };
}

export const mysql = (name: string) => ({ engine: "mysql" as const, name });
