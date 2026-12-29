import { describe, expect, it } from "bun:test";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";

import type { PlanStorageService } from "../src/services/plan-storage";
import {
	planStorageGrowable,
	planStorageOffered,
} from "../src/services/plan-storage-offer";
import { CALLER } from "./helpers/plan-addons-fakes";
import {
	paidStorage,
	SUB,
	storageServer,
	storageSetup,
	TEST_CENTS_PER_GB,
} from "./helpers/plan-storage-fakes";

/** The API error code of a refused call ("" when it was not refused). */
async function codeOf(call: Promise<unknown>): Promise<string> {
	try {
		await call;
		return "";
	} catch (error) {
		return (error as { code?: string }).code ?? String(error);
	}
}

/** Quote, then confirm exactly that price. */
async function buy(
	service: PlanStorageService,
	server: GameServerDoc,
	storageGb: number
) {
	const quote = await service.quote(server, { storageGb });
	return await service.apply(
		server,
		{ acceptedDueNowCents: quote.dueNowCents, storageGb },
		CALLER
	);
}

describe("extra storage off sale", () => {
	it("cannot be quoted or bought without a price", async () => {
		const { jobs, polar, service, storage } = storageSetup({
			deps: { centsPerGb: null },
		});
		const server = storageServer();
		const input = { acceptedDueNowCents: 0, storageGb: 10 };
		expect(await codeOf(service.quote(server, input))).toBe(
			"plan_storage_not_offered"
		);
		expect(await codeOf(service.apply(server, input, CALLER))).toBe(
			"plan_storage_not_offered"
		);
		expect(polar.calls).toEqual([]);
		expect(jobs).toEqual([]);
		expect(storage.record.gb).toBe(0);
		const state = await service.state(server);
		expect(state.offered).toBe(false);
		expect(state.available).toBe(false);
		expect(state.monthlyCentsPerGb).toBeNull();
	});

	it("is not sold today, even with its Polar product mapped", () => {
		expect(
			planStorageOffered({
				billingMode: "subscription",
				polarProducts: { "plan-storage": "prod_storage" },
			})
		).toBe(false);
	});
});

describe("servers that can take extra storage", () => {
	it("takes only customer servers on the platform's Azure account", () => {
		expect(planStorageGrowable("azure", storageServer())).toBe(true);
		expect(planStorageGrowable("hetzner", storageServer())).toBe(false);
		for (const other of [
			{ adopted: { host: "x" }, complimentary: true },
			{ capacityTier: "value" },
			{ complimentary: true },
			{ host: { provider: "x" } },
			{ location: "hel1" },
			{ partner: { id: "p" } },
			{ planId: "no-such-plan" },
		]) {
			expect(planStorageGrowable("azure", storageServer(other))).toBe(false);
		}
	});

	it("refuses trials, hourly servers and extra servers", async () => {
		const { service } = storageSetup();
		const quote = (overrides: Record<string, unknown>) =>
			codeOf(service.quote(storageServer(overrides), { storageGb: 10 }));
		expect(await quote({ trial: { active: true } })).toBe(
			"plan_storage_needs_monthly_plan"
		);
		expect(await quote({ billing: { mode: "usage" } })).toBe(
			"plan_storage_needs_monthly_plan"
		);
		expect(await quote({ extraServerOf: "other" })).toBe(
			"plan_storage_extra_server"
		);
	});
});

describe("buying extra storage", () => {
	it("opens a checkout first and changes nothing before it is paid", async () => {
		const { jobs, polar, service, storage } = storageSetup();
		const result = await buy(service, storageServer(), 20);
		expect(result.checkoutUrl).toBe("https://pay.test/co_1");
		expect(result.state.pendingCheckout).toBe(true);
		expect(polar.calls).toEqual([["checkout", 20]]);
		expect(storage.record.gb).toBe(0);
		expect(storage.record.pendingGb).toBe(20);
		expect(jobs).toEqual([]);
	});

	it("charges more GB pro rata, then restarts to grow the disk", async () => {
		const { jobs, polar, service, storage } = storageSetup({
			record: paidStorage(10),
		});
		const server = storageServer();
		const quote = await service.quote(server, { storageGb: 30 });
		expect(quote.kind).toBe("charge_now");
		expect(quote.restarts).toBe(true);
		expect(quote.monthlyCents).toBe(30 * TEST_CENTS_PER_GB);
		// Half of the period is left.
		expect(quote.dueNowCents).toBe((20 * TEST_CENTS_PER_GB) / 2);
		const result = await buy(service, server, 30);
		expect(polar.calls).toEqual([["raise", SUB, 30]]);
		expect(storage.record.gb).toBe(30);
		// The driver records the disk once it really grew.
		expect(storage.record.diskGb).toBe(10);
		expect(result.state.resize).toBe("waiting");
		expect(jobs).toEqual(["hibernate", "wake"]);
	});

	it("leaves a sleeping server asleep: its next start grows the disk", async () => {
		const { jobs, service, storage } = storageSetup({
			record: paidStorage(10),
		});
		await buy(service, storageServer({ status: "hibernated" }), 20);
		expect(storage.record.gb).toBe(20);
		expect(jobs).toEqual([]);
	});

	it("adds nothing when the payment fails", async () => {
		const { jobs, polar, service, storage } = storageSetup({
			record: paidStorage(10),
		});
		polar.state.raiseFails = true;
		expect(await codeOf(buy(service, storageServer(), 20))).not.toBe("");
		expect(storage.record.gb).toBe(10);
		expect(jobs).toEqual([]);
	});

	it("does not restart again when the webhook was first", async () => {
		const { jobs, polar, service, storage } = storageSetup({
			record: paidStorage(10),
		});
		const { raise } = polar.payments;
		polar.payments.raise = async (id, gb) => {
			await raise(id, gb);
			storage.record = { ...storage.record, gb };
		};
		await buy(service, storageServer(), 20);
		expect(storage.record.gb).toBe(20);
		expect(jobs).toEqual([]);
	});

	it("asks for a new confirmation when the price moved", async () => {
		const { polar, service } = storageSetup();
		expect(
			await codeOf(
				service.apply(
					storageServer(),
					{ acceptedDueNowCents: 1, storageGb: 10 },
					CALLER
				)
			)
		).toBe("quote_changed");
		expect(polar.calls).toEqual([]);
	});

	it("takes no money while the account has an unpaid invoice", async () => {
		const { polar, service } = storageSetup({ record: paidStorage(10) });
		polar.state.unpaidAccount = true;
		expect(await codeOf(buy(service, storageServer(), 20))).not.toBe("");
		expect(polar.calls).toEqual([]);
	});

	it("never lowers the storage and sells it in steps", async () => {
		const { service } = storageSetup({ record: paidStorage(20) });
		const quote = (storageGb: number) =>
			codeOf(service.quote(storageServer(), { storageGb }));
		expect(await quote(10)).toBe("plan_storage_no_shrink");
		expect(await quote(0)).toBe("plan_storage_no_shrink");
		expect(await quote(25)).toBe("plan_storage_step");
		expect(await quote(510)).toBe("plan_storage_limit");
	});

	it("waits while Polar and the record disagree", async () => {
		const quote = (live: Parameters<typeof storageSetup>[0]) =>
			codeOf(
				storageSetup({ record: paidStorage(10), ...live }).service.quote(
					storageServer(),
					{ storageGb: 20 }
				)
			);
		expect(await quote({ live: { seats: 30 } })).toBe("plan_storage_syncing");
		expect(await quote({ live: { status: "past_due" } })).toBe(
			"plan_storage_unpaid"
		);
		expect(await quote({ live: { ending: true } })).toBe("plan_storage_ending");
		expect(await quote({ live: { periodEnd: null } })).toBe(
			"plan_storage_renewing"
		);
	});

	it("is refused while a job runs, starts are paused or it is suspended", async () => {
		const refused = async (
			machine: { pendingJob?: boolean; startsPaused?: boolean },
			overrides: Record<string, unknown> = {}
		) => {
			const { polar, service } = storageSetup({
				machine,
				record: paidStorage(10),
			});
			const code = await codeOf(buy(service, storageServer(overrides), 20));
			expect(polar.calls).toEqual([]);
			return code;
		};
		expect(await refused({ pendingJob: true })).toBe("invalid_state");
		expect(await refused({ startsPaused: true })).not.toBe("");
		expect(await refused({}, { suspendedAt: new Date() })).toBe(
			"invalid_state"
		);
	});
});

describe("paid storage that is not on the disk", () => {
	it("is tried again without a second payment", async () => {
		const { jobs, polar, service } = storageSetup({
			record: paidStorage(20, { diskGb: 10 }),
		});
		const server = storageServer();
		const quote = await service.quote(server, { storageGb: 20 });
		expect(quote).toMatchObject({
			dueNowCents: 0,
			kind: "none",
			restarts: true,
		});
		await buy(service, server, 20);
		expect(polar.calls).toEqual([]);
		expect(jobs).toEqual(["hibernate", "wake"]);
	});

	it("does nothing when the disk has every paid GB", async () => {
		const { jobs, polar, service } = storageSetup({ record: paidStorage(20) });
		await buy(service, storageServer(), 20);
		expect(polar.calls).toEqual([]);
		expect(jobs).toEqual([]);
	});
});

describe("storage that is no longer paid", () => {
	it("can be bought again for exactly what the disk has", async () => {
		const { polar, service } = storageSetup({
			record: { diskGb: 20, lapsedAt: new Date(), stoppedAt: new Date() },
		});
		const server = storageServer({ status: "hibernated" });
		const state = await service.state(server);
		expect(state).toMatchObject({
			available: true,
			minGb: 20,
			payment: "due",
		});
		expect(await codeOf(service.quote(server, { storageGb: 10 }))).toBe(
			"plan_storage_no_shrink"
		);
		const result = await buy(service, server, 20);
		expect(result.checkoutUrl).not.toBeNull();
		expect(polar.calls).toEqual([["checkout", 20]]);
	});

	it("starts the server again once removed seats are paid", async () => {
		const { jobs, service, storage } = storageSetup({
			record: paidStorage(10, { diskGb: 20, stoppedAt: new Date() }),
		});
		await buy(service, storageServer({ status: "hibernated" }), 20);
		expect(storage.record.stoppedAt).toBeNull();
		expect(jobs).toEqual(["wake"]);
	});
});
