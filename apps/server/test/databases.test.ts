import { describe, expect, test } from "bun:test";
import {
	DatabaseResponseSchema,
	DatabasesResponseSchema,
	databaseLimits,
} from "@alchemy/shared/databases";

import { ApiHttpError } from "../src/lib/errors";
import { generateDatabasePassword } from "../src/services/databases";
import {
	connectDatabasesBilling,
	DATABASES_BILLING_NOT_CONNECTED,
	databasesBilling,
} from "../src/services/databases-billing";
import { RpcError } from "../src/tunnel/rpc";
import {
	harness,
	mysql,
	recordingBilling,
	refusal,
	SERVER,
	USER,
} from "./helpers/databases-harness";

/** A generated database password: 32 URL-safe characters. */
const PASSWORD_SHAPE = /^[A-Za-z0-9_-]{32}$/;

describe("passwords", () => {
	test("create returns the password once, with how the game connects", async () => {
		const h = harness();
		const created = await h.service.create(SERVER, mysql("luckperms"), USER);
		expect(created.password).toMatch(PASSWORD_SHAPE);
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
		expect(rotated.password).toMatch(PASSWORD_SHAPE);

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
		expect(written).not.toContain('password":');
	});

	test("a generated password has 192 bits and never needs quoting", () => {
		const seen = new Set<string>();
		for (let index = 0; index < 50; index += 1) {
			const password = generateDatabasePassword();
			expect(password).toMatch(PASSWORD_SHAPE);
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
		const h = harness({ billing: () => DATABASES_BILLING_NOT_CONNECTED });
		const local = { ...SERVER, simulated: true };
		const created = await h.service.create(local, mysql("luckperms"), USER);
		expect(created.password.length).toBe(32);
		expect((await h.service.list(local)).simulated).toBe(true);
		await h.service.rotatePassword(local, created.database.id, USER);
		await h.service.remove(local, created.database.id, USER);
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
			["on", { addonId: "database-mysql", serverId: SERVER.id, userId: USER }],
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
