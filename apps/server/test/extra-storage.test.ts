import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { UsageRecord } from "@alchemy/db/models/usage-record.model";
import { EXTRA_STORAGE_ADDON } from "@alchemy/shared/addons";
import { extraStorageMonthlyCents } from "@alchemy/shared/extra-storage";
import { PLANS, planVolumeGbIn } from "@alchemy/shared/plans";
import mongoose from "mongoose";

import { addonHandler, catalogAddons, serverAddons } from "../src/addons";
import {
	EXTRA_STORAGE_FIELD,
	extraStorageAllowed,
	extraStorageHandler,
	extraStorageModelReady,
	serverDataDiskGb,
	serverExtraStorageGb,
} from "../src/addons/extra-storage";
import {
	billedAddonIds,
	billedAddonUnits,
	journalAddonFields,
	journaledAddonUnits,
	METERED_ADDONS,
} from "../src/billing/metered-addons";
import { usageEvents } from "../src/billing/usage";
import { recordCents } from "../src/billing/usage-minimum";
import { ApiHttpError } from "../src/lib/errors";
import { useMemoryLeases } from "../src/lib/server-action-lock";
import { type ActivityListener, onActivity } from "../src/services/activity";
import {
	assertExtraStorageAccepted,
	keptVolumeSet,
} from "../src/services/plan-change";
import {
	change,
	type FakeServer,
	fakeRecord,
	fakeServer,
	SERVER_ID,
} from "./helpers/plan-change-fakes";

/**
 * Extra storage without MongoDB: the records are plain objects, the store,
 * queue, hub and billing are fakes, and activity entries are read through
 * `onActivity` (their database write fails fast and is ignored).
 */

// Activity writes have no database here: fail at once instead of buffering.
mongoose.set("bufferCommands", false);

const activity: Parameters<ActivityListener>[0][] = [];
let stopListening: (() => void) | null = null;
// The plan change lease (#64) is held in memory: there is no database.
let mongoLeases: (() => void) | null = null;
beforeAll(() => {
	stopListening = onActivity((entry) => {
		activity.push(entry);
	});
	mongoLeases = useMemoryLeases();
});
afterAll(() => {
	stopListening?.();
	mongoLeases?.();
});

/** What the model patch (see the report, "Needed from others") declares. */
function declareModelFields(): void {
	const serverField: string = EXTRA_STORAGE_FIELD;
	if (!GameServer.schema.path(serverField)) {
		GameServer.schema.add({ [serverField]: { type: Number } });
	}
	for (const field of [
		"minutesExtraStorage",
		"reportedMinutesExtraStorage",
		"inflightMinutesExtraStorage",
	]) {
		if (!UsageRecord.schema.path(field)) {
			UsageRecord.schema.add({ [field]: { type: Number } });
		}
	}
}

async function errorOf(fn: () => Promise<unknown>): Promise<ApiHttpError> {
	try {
		await fn();
	} catch (error) {
		expect(error).toBeInstanceOf(ApiHttpError);
		return error as ApiHttpError;
	}
	throw new Error("expected an ApiHttpError");
}

/** The fake server is in fsn1, a Hetzner location with its own disk sizes. */
const EMBER_GB = planVolumeGbIn("ember", "fsn1");
const SPARK_GB = planVolumeGbIn("spark", "fsn1");
const EMBER_TO_SPARK_GB = EMBER_GB - SPARK_GB;

describe("model gate (before the model patch lands)", () => {
	test("extra storage stays unavailable while the records cannot hold it", () => {
		// Runs first in this file: the fields are declared further down.
		if (GameServer.schema.path(EXTRA_STORAGE_FIELD)) {
			return; // The model patch already landed in this tree.
		}
		expect(extraStorageModelReady("usage")).toBe(false);
		expect(extraStorageModelReady("disabled")).toBe(false);
		expect(extraStorageHandler.offered({ billingMode: "usage" } as never)).toBe(
			false
		);
		expect(extraStorageAllowed(fakeRecord(), "usage")).toBe(false);
	});

	test("a downgrade is refused as before while the gate is closed", async () => {
		if (GameServer.schema.path(EXTRA_STORAGE_FIELD)) {
			return;
		}
		const error = await errorOf(() =>
			change(fakeServer(), "spark", { extraStorageGb: EMBER_TO_SPARK_GB })
		);
		expect(error.status).toBe(400);
		expect(error.code).toBe("plan_change_invalid");
		expect(error.details).toEqual({ code: "volume_shrink" });
	});
});

describe("extra storage handler", () => {
	beforeAll(declareModelFields);

	test("is registered and offered with usage billing or no billing", () => {
		expect(addonHandler("extra-storage")).toBe(extraStorageHandler);
		expect(extraStorageModelReady("usage")).toBe(true);
		const offered = (billingMode: "usage" | "subscription" | "disabled") =>
			extraStorageHandler.offered({
				billingMode,
				polarProducts: { "extra-storage": "prod_x" },
				stableIp: true,
			});
		expect(offered("usage")).toBe(true);
		expect(offered("disabled")).toBe(true);
		// Not sold with subscription billing yet (see the report).
		expect(offered("subscription")).toBe(false);
		const entry = catalogAddons({
			billingMode: "usage",
			polarProducts: {},
			stableIp: true,
		}).find((addon) => addon.id === "extra-storage");
		expect(entry).toMatchObject({
			offered: true,
			priceMonthlyCents: EXTRA_STORAGE_ADDON.priceMonthlyCents,
			unit: "gb",
		});
	});

	test("on, raise, lower, off: state and DTO from the record", () => {
		const offered = ["extra-storage"];
		const entryOf = (fields: Record<string, unknown>) =>
			serverAddons(fakeRecord(fields), offered).find(
				(addon) => addon.id === "extra-storage"
			);
		// Off: absent field.
		expect(entryOf({})).toEqual({
			available: true,
			dataDiskGb: EMBER_GB,
			id: "extra-storage",
			on: false,
			pending: false,
			quantity: 0,
		});
		// On, then raised and lowered: the quantity follows the record.
		for (const gb of [15, 47, 22]) {
			expect(
				entryOf({ [EXTRA_STORAGE_FIELD]: gb, hetzner: { volumeGb: 62 } })
			).toMatchObject({ dataDiskGb: 62, on: true, quantity: gb });
		}
		// Off again.
		expect(entryOf({ [EXTRA_STORAGE_FIELD]: 0 })).toMatchObject({
			on: false,
			quantity: 0,
		});
		// Never on a trial.
		expect(entryOf({ trial: { active: true } })?.available).toBe(false);
		expect(serverExtraStorageGb({ [EXTRA_STORAGE_FIELD]: 21.2 } as never)).toBe(
			22
		);
		expect(serverDataDiskGb({ hetzner: null as never, planId: "blaze" })).toBe(
			PLANS.blaze.volumeGb
		);
	});

	test("the add-on routes cannot switch it", async () => {
		expect(() =>
			extraStorageHandler.assertAvailable({}, {
				billingMode: "usage",
			} as never)
		).toThrow("Extra storage follows your plan");
		for (const enabled of [true, false]) {
			const error = await errorOf(() =>
				extraStorageHandler.plan({} as never, fakeServer() as never, enabled, {
					email: "a@b.c",
					id: "user-1",
					name: "A",
				})
			);
			expect(error.status).toBe(409);
			expect(error.code).toBe("addon_not_switchable");
		}
	});

	test("usage meter: GB-minutes, priced from the catalog", () => {
		const server = { [EXTRA_STORAGE_FIELD]: 22 } as never;
		const billed = billedAddonIds(server);
		expect(billed).toEqual(["extra-storage"]);
		const journal = journalAddonFields(
			billed,
			billedAddonUnits(server, billed)
		);
		expect(journal).toEqual({
			addons: ["extra-storage"],
			addonUnits: { "extra-storage": 22 },
			staticIp: false,
		});
		const meter = METERED_ADDONS.find((addon) => addon.id === "extra-storage");
		if (!meter) {
			throw new Error("extra storage is not metered");
		}
		expect(journaledAddonUnits(journal, meter)).toBe(22);
		// Older journals (no units) count one unit, as Static IP always does.
		expect(journaledAddonUnits({}, meter)).toBe(1);
		expect(billedAddonIds({ [EXTRA_STORAGE_FIELD]: 0 } as never)).toEqual([]);

		// One hour of 22 GB: 1320 GB-minutes, sent under `extra_storage`.
		const record = {
			_id: "r1",
			minutesExtraStorage: 60 * 22,
			minutesHibernated: 60,
			minutesRunning: 0,
			periodStart: new Date("2026-11-01T10:00:00Z"),
			planId: "spark",
			planScopedIds: true,
			reportedMinutesHibernated: 0,
			reportedMinutesRunning: 0,
			serverId: { toString: () => SERVER_ID },
			userId: "user-1",
		};
		const events = usageEvents(record as never, new Date());
		const storage = events.find(
			(event) => event.metadata.state === "extra_storage"
		);
		expect(storage?.metadata.minutes).toBe(1320);
		expect(storage?.externalId).toBe(
			`${SERVER_ID}:2026-11-01T10:00:00.000Z:spark:extra_storage:1320`
		);
		// The monthly minimum prices it from the catalog: 22 GB for an hour.
		const storageCents =
			recordCents({ ...record, minutesHibernated: 0 } as never) -
			recordCents({
				...record,
				minutesExtraStorage: 0,
				minutesHibernated: 0,
			} as never);
		expect(storageCents).toBeCloseTo(22 * EXTRA_STORAGE_ADDON.priceHourlyCents);
	});
});

describe("plan change keeps the larger data disk", () => {
	beforeAll(declareModelFields);

	test("a downgrade keeps the Volume and turns extra storage on", async () => {
		activity.length = 0;
		const { result, updates, jobs } = await change(fakeServer(), "spark", {
			extraStorageGb: EMBER_TO_SPARK_GB,
		});
		expect(result.apply).toBe("immediate");
		expect(jobs).toEqual([]); // Asleep, no growth: applies on the next wake.
		expect(updates[0]).toMatchObject({
			[EXTRA_STORAGE_FIELD]: EMBER_TO_SPARK_GB,
			planId: "spark",
		});
		// The stored size already equals the disk: nothing to pin.
		expect(updates[0]?.["hetzner.volumeGb"]).toBeUndefined();
		const saved = result.server as unknown as FakeServer;
		expect(serverExtraStorageGb(saved as never)).toBe(EMBER_TO_SPARK_GB);
		expect(saved.hetzner).toEqual({
			volumeGb: EMBER_GB,
			volumeId: "vol-1",
		});
		const entry = activity.find((a) => a.type === "server.plan_changed");
		expect(entry?.message).toBe(
			`Plan changed from Medium to Small (keeps the ${EMBER_GB} GB data disk with ${EMBER_TO_SPARK_GB} GB of extra storage)`
		);
		expect(entry?.metadata).toMatchObject({
			dataDiskGb: EMBER_GB,
			extraStorageGb: EMBER_TO_SPARK_GB,
			keepsLargerVolume: true,
			previousExtraStorageGb: 0,
		});
	});

	test("a running server restarts on the smaller plan with its disk", async () => {
		const { result, jobs } = await change(
			fakeServer({ status: "active" }),
			"spark",
			{ extraStorageGb: EMBER_TO_SPARK_GB }
		);
		expect(result.apply).toBe("hibernate_then_redeploy");
		expect(jobs).toEqual(["hibernate", "wake"]);
	});

	test("a Volume of unknown size is pinned so the next deploy cannot shrink it", async () => {
		// Pre-v5 Medium Volume: exists, size never reported (floored at 40).
		const server = fakeServer({ hetzner: { volumeGb: null, volumeId: "v" } });
		const disk = serverDataDiskGb(server as never) ?? 0;
		expect(disk).toBeGreaterThan(SPARK_GB);
		const { updates } = await change(server, "spark", {
			extraStorageGb: disk - SPARK_GB,
		});
		expect(updates[0]?.["hetzner.volumeGb"]).toBe(disk);
		expect(keptVolumeSet(server as never, disk, false)).toEqual({});
		expect(
			keptVolumeSet({ hetzner: { volumeGb: disk } } as never, disk, true)
		).toEqual({});
	});

	test("no charge without the client's confirmation of the GB", async () => {
		// Old clients send no `extraStorageGb`: today's answer.
		const old = await errorOf(() => change(fakeServer(), "spark"));
		expect(old.status).toBe(400);
		expect(old.code).toBe("plan_change_invalid");
		expect(old.details).toEqual({ code: "volume_shrink" });
		// A stale number: 409 with the right one.
		const stale = await errorOf(() =>
			change(fakeServer(), "spark", { extraStorageGb: 3 })
		);
		expect(stale.status).toBe(409);
		expect(stale.code).toBe("extra_storage_changed");
		expect(stale.details).toEqual({ extraStorageGb: EMBER_TO_SPARK_GB });
	});

	test("subscription billing and trials keep today's refusal", async () => {
		const sub = await errorOf(() =>
			change(
				fakeServer({ billing: { mode: "subscription" } }),
				"spark",
				{ extraStorageGb: EMBER_TO_SPARK_GB },
				"subscription"
			)
		);
		expect(sub.details).toEqual({ code: "volume_shrink" });
		expect(
			extraStorageAllowed(fakeRecord({ trial: { active: true } }), "usage")
		).toBe(false);
		expect(
			extraStorageAllowed(
				fakeRecord({ billing: { mode: "subscription" } }),
				"usage"
			)
		).toBe(false);
		expect(extraStorageAllowed(fakeRecord(), "disabled")).toBe(true);
	});

	test("moving up lowers extra storage, then turns it off", async () => {
		activity.length = 0;
		// A Small server that kept a 62 GB disk (47 GB extra).
		const kept = fakeServer({
			[EXTRA_STORAGE_FIELD]: 62 - SPARK_GB,
			hetzner: { volumeGb: 62, volumeId: "vol-1" },
			planId: "spark",
		});
		// Lowering needs no confirmation (old clients may move up).
		const lower = await change(kept, "ember");
		expect(lower.updates[0]?.[EXTRA_STORAGE_FIELD]).toBe(
			62 - EMBER_GB
		);
		const off = await change(kept, "blaze");
		expect(off.updates[0]?.[EXTRA_STORAGE_FIELD]).toBe(0);
		expect(off.result.apply).toBe("immediate");
		expect(off.jobs).toEqual(["hibernate"]); // The Volume grows to Large's size.
		expect(
			activity
				.filter((a) => a.type === "server.plan_changed")
				.map((a) => a.message)
		).toEqual([
			`Plan changed from Small to Medium (keeps the 62 GB data disk with ${62 - EMBER_GB} GB of extra storage)`,
			"Plan changed from Small to Large (extra storage removed: the plan includes the whole data disk)",
		]);
	});

	test("the free move off a retired plan stays free", async () => {
		const { updates } = await change(
			fakeServer({
				hetzner: { volumeGb: PLANS.inferno.volumeGb, volumeId: "v" },
				planId: "inferno",
			}),
			"blaze"
		);
		expect(updates[0]?.[EXTRA_STORAGE_FIELD]).toBeUndefined();
	});

	test("the accepted GB check", () => {
		const refusal = {
			code: "volume_shrink" as const,
			message: "no",
			ok: false as const,
		};
		const run = (accepted: number | undefined, current = 0, next = 15) =>
			assertExtraStorageAccepted({
				accepted,
				currentExtraGb: current,
				extraStorageGb: next,
				refusal,
			});
		expect(() => run(15)).not.toThrow();
		expect(() => run(undefined, 20, 15)).not.toThrow(); // lower
		expect(() => run(undefined, 15, 0)).not.toThrow(); // off
		expect(() => run(undefined)).toThrow("no");
		expect(() => run(14)).toThrow("15 GB of extra storage");
		expect(extraStorageMonthlyCents(15)).toBe(150);
	});
});
