import { describe, expect, test } from "bun:test";
import type { DatabaseEngineId } from "@alchemy/shared/databases";

import { RpcError } from "../src/tunnel/rpc";
import {
	harness,
	mysql,
	refusal,
	SERVER,
	USER,
} from "./helpers/databases-harness";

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
				h.service.update(
					SERVER,
					database.id,
					open(["example.com"], false),
					USER
				)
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
