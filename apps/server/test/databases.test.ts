import { describe, expect, test } from "bun:test";
import {
	type DatabaseEngineId,
	DatabaseResponseSchema,
	DatabasesResponseSchema,
	databaseLimits,
} from "@alchemy/shared/databases";

import { ApiHttpError, toApiHttpError } from "../src/lib/errors";
import type { Logger } from "../src/lib/logger";
import type { ActivityInput } from "../src/services/activity";
import {
	type DatabaseAgent,
	type DatabaseRecord,
	type DatabaseRecordStore,
	type DatabaseServerRef,
	DatabaseService,
	type DatabaseServiceDeps,
	DuplicateDatabaseError,
	generateDatabasePassword,
} from "../src/services/databases";
import {
	connectDatabasesBilling,
	DATABASES_BILLING_NOT_CONNECTED,
	type DatabasesBilling,
	type DatabasesBillingChange,
	databasesBilling,
} from "../src/services/databases-billing";
import { RpcError } from "../src/tunnel/rpc";

const SERVER: DatabaseServerRef = {
	id: "64f000000000000000000011",
	status: "active",
	trial: false,
};
const USER = "user-1";

/** Records in memory, with the unique name rule of the real collection. */
function memoryStore() {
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

interface AgentCall {
	method: string;
	params: Record<string, unknown>;
}

/** A scripted agent: records calls and answers like the simulated driver. */
function fakeAgent(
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
			return failure
				? Promise.reject(failure)
				: Promise.resolve(answer(call));
		}) as DatabaseAgent["call"],
		hasFeature: (_serverId, feature) =>
			(options.features ?? ["databases"]).includes(feature),
		isConnected: () => options.connected ?? true,
	};
	return { agent, calls, engines };
}

function recordingBilling(connected = true) {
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

function harness(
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

async function refusal(promise: Promise<unknown>): Promise<{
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

const mysql = (name: string) => ({ engine: "mysql" as const, name });

describe("passwords", () => {
	test("create returns the password once, with how the game connects", async () => {
		const h = harness();
		const created = await h.service.create(SERVER, mysql("luckperms"), USER);
		expect(created.password).toMatch(/^[A-Za-z0-9_-]{32}$/);
		expect(created.connection).toEqual({
			database: "luckperms",
			engine: "mysql",
			host: "alchemy-db-mysql",
			jdbcUrl: "jdbc:mysql://alchemy-db-mysql:3306/luckperms",
			port: 3306,
			user: "luckperms",
		});
		// The agent got the same password, once, with the engine's memory limit.
		expect(h.calls).toEqual([
			{
				method: "database.create",
				params: {
					engine: "mysql",
					memoryMb: databaseLimits().engines.mysql.memoryMb,
					name: "luckperms",
					password: created.password,
					user: "luckperms",
				},
			},
		]);
	});

	test("get and list never return a password, and nothing stores one", async () => {
		const h = harness();
		const created = await h.service.create(SERVER, mysql("luckperms"), USER);
		const rotated = await h.service.rotatePassword(
			SERVER,
			created.database.id,
			USER
		);
		expect(rotated.password).not.toBe(created.password);
		expect(rotated.password).toMatch(/^[A-Za-z0-9_-]{32}$/);

		const listed = await h.service.list(SERVER);
		const one = await h.service.get(SERVER, created.database.id);
		expect(DatabasesResponseSchema.safeParse(listed).success).toBe(true);
		expect(DatabaseResponseSchema.safeParse(one).success).toBe(true);
		for (const answer of [listed, one, h.rows]) {
			const text = JSON.stringify(answer);
			expect(text).not.toContain(created.password);
			expect(text).not.toContain(rotated.password);
			expect(text).not.toContain("password");
		}
		expect(listed.databases[0]?.dumpAt).toBe("2027-01-15T08:00:00.000Z");
	});

	test("no activity entry and no log line carries a password", async () => {
		const passwords = [
			"Aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
			"Bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
			"Cccccccccccccccccccccccccccccccc",
		];
		let next = 0;
		const h = harness({
			agentOptions: {
				// The engine error quotes nothing here, but a failed call must
				// still not put the password it carried into a log line.
				fail: (call) =>
					call.params.name === "broken"
						? new RpcError("internal", "mysql: create database failed: exit 1")
						: undefined,
			},
			generatePassword: () => {
				const password = passwords[next] ?? "";
				next += 1;
				return password;
			},
		});
		const created = await h.service.create(SERVER, mysql("luckperms"), USER);
		await h.service.rotatePassword(SERVER, created.database.id, USER);
		await refusal(h.service.create(SERVER, mysql("broken"), USER));
		await h.service.remove(SERVER, created.database.id, USER);

		expect(next).toBe(3);
		expect(h.activity.map((entry) => entry.type)).toEqual([
			"database.created",
			"database.password_rotated",
			"database.deleted",
		]);
		expect(h.logs.length).toBeGreaterThan(0);
		const written = JSON.stringify([h.activity, h.logs]);
		for (const password of passwords) {
			expect(written).not.toContain(password);
		}
		expect(written).not.toContain("password\":");
	});

	test("a generated password has 192 bits and never needs quoting", () => {
		const seen = new Set<string>();
		for (let index = 0; index < 50; index += 1) {
			const password = generateDatabasePassword();
			expect(password).toMatch(/^[A-Za-z0-9_-]{32}$/);
			seen.add(password);
		}
		expect(seen.size).toBe(50);
	});
});

describe("refusals", () => {
	test("the limit of databases per engine is enforced", async () => {
		const h = harness();
		const max = databaseLimits().engines.mysql.maxDatabases;
		for (let index = 0; index < max; index += 1) {
			await h.service.create(SERVER, mysql(`db_${index}`), USER);
		}
		expect(
			await refusal(h.service.create(SERVER, mysql("one_more"), USER))
		).toEqual({ code: "limit_reached", status: 409 });
		expect(h.calls).toHaveLength(max);
		// Another engine has its own limit; Redis holds exactly one instance.
		await h.service.create(SERVER, { engine: "redis" }, USER);
		expect(
			await refusal(h.service.create(SERVER, { engine: "redis" }, USER))
		).toEqual({ code: "limit_reached", status: 409 });
		const listed = await h.service.list(SERVER);
		expect(
			listed.engines.map((engine) => [engine.engine, engine.used, engine.limit])
		).toEqual([
			["mysql", max, max],
			["postgres", 0, databaseLimits().engines.postgres.maxDatabases],
			["redis", 1, 1],
		]);
	});

	test("a name already used on that engine is refused without calling the agent", async () => {
		const h = harness();
		await h.service.create(SERVER, mysql("luckperms"), USER);
		expect(
			await refusal(h.service.create(SERVER, mysql("luckperms"), USER))
		).toEqual({ code: "already_exists", status: 409 });
		expect(h.calls).toHaveLength(1);
		// The same name on another engine is a different database.
		await h.service.create(
			SERVER,
			{ engine: "postgres", name: "luckperms" },
			USER
		);
		expect(h.rows).toHaveLength(2);
	});

	test("nothing can be created, rotated or deleted while the server sleeps", async () => {
		const h = harness();
		const created = await h.service.create(SERVER, mysql("luckperms"), USER);
		h.calls.length = 0;
		for (const status of ["hibernating", "hibernated", "waking"] as const) {
			const asleep = { ...SERVER, status };
			expect(
				await refusal(h.service.create(asleep, mysql("second"), USER))
			).toEqual({ code: "server_asleep", status: 409 });
			expect(
				await refusal(
					h.service.rotatePassword(asleep, created.database.id, USER)
				)
			).toEqual({ code: "server_asleep", status: 409 });
			expect(
				await refusal(h.service.remove(asleep, created.database.id, USER))
			).toEqual({ code: "server_asleep", status: 409 });
			// Reading still works, and says why nothing can be changed.
			const listed = await h.service.list(asleep);
			expect(listed.asleep).toBe(true);
			expect(listed.databases).toHaveLength(1);
			expect(listed.databases[0]?.dumpAt).toBeUndefined();
		}
		expect(h.calls).toEqual([]);
		expect(h.rows).toHaveLength(1);
	});

	test("an agent without the databases feature is too old", async () => {
		const h = harness({ agentOptions: { features: ["players", "worlds"] } });
		expect(
			await refusal(h.service.create(SERVER, mysql("luckperms"), USER))
		).toEqual({ code: "agent_too_old", status: 409 });
		expect(h.calls).toEqual([]);
		expect(h.rows).toEqual([]);
	});

	test("an awake server whose agent is offline answers 503, not asleep", async () => {
		const h = harness({ agentOptions: { connected: false } });
		expect(
			await refusal(h.service.create(SERVER, mysql("luckperms"), USER))
		).toEqual({ code: "agent_offline", status: 503 });
	});

	test("an engine the agent cannot run is unavailable, and leaves nothing behind", async () => {
		const h = harness({
			agentOptions: {
				fail: () =>
					new RpcError(
						"unsupported",
						"The mysql engine is not available: its image is not pinned by digest"
					),
			},
		});
		expect(
			await refusal(h.service.create(SERVER, mysql("luckperms"), USER))
		).toEqual({ code: "engine_unavailable", status: 409 });
		expect(h.rows).toEqual([]);
		expect(h.activity).toEqual([]);
		// The charge that was started for the engine is stopped again.
		expect(h.billing.events.map(([kind]) => kind)).toEqual(["on", "off"]);
	});

	test("add-ons are not offered on a trial server", async () => {
		const h = harness();
		expect(
			await refusal(
				h.service.create({ ...SERVER, trial: true }, mysql("luckperms"), USER)
			)
		).toEqual({ code: "addon_unavailable", status: 409 });
		expect(h.calls).toEqual([]);
	});

	test("an unknown database id is not found", async () => {
		const h = harness();
		expect(await refusal(h.service.get(SERVER, "missing"))).toEqual({
			code: "not_found",
			status: 404,
		});
		const created = await h.service.create(SERVER, mysql("luckperms"), USER);
		// A database of one server cannot be reached through another.
		expect(
			await refusal(
				h.service.rotatePassword(
					{ ...SERVER, id: "64f000000000000000000012" },
					created.database.id,
					USER
				)
			)
		).toEqual({ code: "not_found", status: 404 });
	});
});

describe("billing seam", () => {
	test("without the payment port a real engine is never handed out", async () => {
		const h = harness({ billing: () => DATABASES_BILLING_NOT_CONNECTED });
		expect(
			await refusal(h.service.create(SERVER, mysql("luckperms"), USER))
		).toEqual({ code: "addon_unavailable", status: 409 });
		expect(h.calls).toEqual([]);
		expect(h.rows).toEqual([]);
	});

	test("a simulated preview works end to end without the payment port", async () => {
		const h = harness({
			billing: () => DATABASES_BILLING_NOT_CONNECTED,
			simulated: true,
		});
		const created = await h.service.create(SERVER, mysql("luckperms"), USER);
		expect(created.password.length).toBe(32);
		expect((await h.service.list(SERVER)).simulated).toBe(true);
		await h.service.rotatePassword(SERVER, created.database.id, USER);
		await h.service.remove(SERVER, created.database.id, USER);
		expect(h.rows).toEqual([]);
	});

	test("the default seam is not connected until an adapter is plugged in", () => {
		expect(databasesBilling().connected).toBe(false);
		const { billing } = recordingBilling();
		connectDatabasesBilling(billing);
		expect(databasesBilling()).toBe(billing);
		connectDatabasesBilling();
		expect(databasesBilling()).toBe(DATABASES_BILLING_NOT_CONNECTED);
	});

	test("the add-on is charged from the first database of an engine to the last", async () => {
		const h = harness();
		const first = await h.service.create(SERVER, mysql("luckperms"), USER);
		const second = await h.service.create(SERVER, mysql("shop"), USER);
		expect(h.billing.events).toEqual([
			[
				"on",
				{ addonId: "database-mysql", serverId: SERVER.id, userId: USER },
			],
		]);
		expect(await h.service.remove(SERVER, second.database.id, USER)).toEqual({
			engineRemoved: false,
			ok: true,
		});
		expect(h.billing.events).toHaveLength(1);
		// Deleting the last database removes the engine and stops the charge.
		expect(await h.service.remove(SERVER, first.database.id, USER)).toEqual({
			engineRemoved: true,
			ok: true,
		});
		expect(h.engines.has("mysql")).toBe(false);
		expect(h.billing.events.at(-1)).toEqual([
			"off",
			{ addonId: "database-mysql", serverId: SERVER.id, userId: USER },
		]);
		expect(h.rows).toEqual([]);
	});

	test("a refused payment creates nothing", async () => {
		const { billing } = recordingBilling();
		const h = harness({
			billing: () => ({
				...billing,
				engineOn: () =>
					Promise.reject(
						new ApiHttpError(402, "payment_required", "Wallet not connected")
					),
			}),
		});
		expect(
			await refusal(h.service.create(SERVER, mysql("luckperms"), USER))
		).toEqual({ code: "payment_required", status: 402 });
		expect(h.calls).toEqual([]);
		expect(h.rows).toEqual([]);
	});
});

describe("delete", () => {
	test("a database already gone on the server still loses its record", async () => {
		const h = harness({
			agentOptions: {
				fail: (call) =>
					call.method === "database.delete"
						? new RpcError("not_found", "Database not found")
						: undefined,
			},
		});
		const created = await h.service.create(SERVER, mysql("luckperms"), USER);
		expect(await h.service.remove(SERVER, created.database.id, USER)).toEqual({
			engineRemoved: true,
			ok: true,
		});
		expect(h.rows).toEqual([]);
	});

	test("a delete the agent could not do keeps the record", async () => {
		const h = harness({
			agentOptions: {
				fail: (call) =>
					call.method === "database.delete"
						? new RpcError("internal", "docker rm failed")
						: undefined,
			},
		});
		const created = await h.service.create(SERVER, mysql("luckperms"), USER);
		expect(
			await refusal(h.service.remove(SERVER, created.database.id, USER))
		).toEqual({ code: "internal", status: 502 });
		expect(h.rows).toHaveLength(1);
		expect(h.billing.events.map(([kind]) => kind)).toEqual(["on"]);
	});
});

describe("outside access", () => {
	const open = (allowList: string[], enabled: boolean) => ({
		outsideAccess: { allowList, enabled },
	});

	test("ranges wider than the limit are refused, the whole internet first of all", async () => {
		const h = harness();
		const { database } = await h.service.create(
			SERVER,
			mysql("luckperms"),
			USER
		);
		for (const entry of ["0.0.0.0/0", "::/0", "10.0.0.0/8", "2001:db8::/32"]) {
			// Refused whether the switch is asked on or off.
			for (const enabled of [true, false]) {
				expect(
					await refusal(
						h.service.update(SERVER, database.id, open([entry], enabled), USER)
					)
				).toEqual({ code: "range_too_wide", status: 400 });
			}
		}
		expect(
			await refusal(
				h.service.update(SERVER, database.id, open(["example.com"], false), USER)
			)
		).toEqual({ code: "bad_request", status: 400 });
		expect(h.rows[0]?.outsideAccess).toEqual({ allowList: [], enabled: false });
	});

	test("turning it on is refused while encrypted connections are not available", async () => {
		const h = harness();
		const { database } = await h.service.create(
			SERVER,
			mysql("luckperms"),
			USER
		);
		expect(
			await refusal(
				h.service.update(SERVER, database.id, open(["203.0.113.7"], true), USER)
			)
		).toEqual({ code: "outside_access_unavailable", status: 409 });
		expect(h.rows[0]?.outsideAccess.enabled).toBe(false);
		expect((await h.service.list(SERVER)).outsideAccessAvailable).toBe(false);
		// The allow-list can be prepared while the switch stays off.
		const saved = await h.service.update(
			SERVER,
			database.id,
			open(["203.0.113.7", " 2001:DB8::1 "], false),
			USER
		);
		expect(saved.database.outsideAccess).toEqual({
			allowList: ["203.0.113.7", "2001:db8::1"],
			enabled: false,
		});
	});

	test("with encryption and the firewall in place it applies to the whole engine", async () => {
		const applied: unknown[] = [];
		const h = harness({
			outsideAccess: {
				apply: (serverId, engine, outsideAccess) => {
					applied.push([serverId, engine, outsideAccess]);
					return Promise.resolve();
				},
				available: (engine: DatabaseEngineId) => engine === "mysql",
			},
		});
		const first = await h.service.create(SERVER, mysql("luckperms"), USER);
		await h.service.create(SERVER, mysql("shop"), USER);
		const other = await h.service.create(
			SERVER,
			{ engine: "postgres", name: "stats" },
			USER
		);
		// Never on with an empty allow-list.
		expect(
			await refusal(
				h.service.update(SERVER, first.database.id, open([], true), USER)
			)
		).toEqual({ code: "bad_request", status: 400 });
		await h.service.update(
			SERVER,
			first.database.id,
			open(["203.0.113.7"], true),
			USER
		);
		expect(applied).toEqual([
			[SERVER.id, "mysql", { allowList: ["203.0.113.7"], enabled: true }],
		]);
		expect(h.rows.map((row) => [row.name, row.outsideAccess.enabled])).toEqual([
			["luckperms", true],
			["shop", true],
			["stats", false],
		]);
		// An engine without encryption stays refused.
		expect(
			await refusal(
				h.service.update(
					SERVER,
					other.database.id,
					open(["203.0.113.7"], true),
					USER
				)
			)
		).toEqual({ code: "outside_access_unavailable", status: 409 });
	});
});

describe("loading a dump", () => {
	test("needs the database name typed, and says when there is no dump", async () => {
		const h = harness({
			agentOptions: {
				fail: (call) =>
					call.method === "database.loadDump" && call.params.name === "shop"
						? new RpcError("not_found", "There is no dump of this database")
						: undefined,
			},
		});
		const lp = await h.service.create(SERVER, mysql("luckperms"), USER);
		const shop = await h.service.create(SERVER, mysql("shop"), USER);
		h.calls.length = 0;
		for (const confirm of ["", "LuckPerms", "shop"]) {
			expect(
				await refusal(
					h.service.loadDump(SERVER, lp.database.id, { confirm }, USER)
				)
			).toEqual({ code: "confirmation_required", status: 400 });
		}
		expect(h.calls).toEqual([]);
		expect(
			await h.service.loadDump(
				SERVER,
				lp.database.id,
				{ confirm: "luckperms" },
				USER
			)
		).toEqual({ ok: true });
		expect(h.calls).toEqual([
			{
				method: "database.loadDump",
				params: { engine: "mysql", name: "luckperms" },
			},
		]);
		expect(
			await refusal(
				h.service.loadDump(SERVER, shop.database.id, { confirm: "shop" }, USER)
			)
		).toEqual({ code: "dump_missing", status: 409 });
		expect(h.activity.at(-1)?.type).toBe("database.dump_loaded");
	});
});
