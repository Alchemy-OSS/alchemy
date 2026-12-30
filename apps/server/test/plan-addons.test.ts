import { describe, expect, it } from "bun:test";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";

import { UNPAID_ACCOUNT_MESSAGE } from "../src/billing/account-unpaid";
import { ApiHttpError } from "../src/lib/errors";
import { quotePlanAddons } from "../src/services/plan-addons-quote";
import {
	CALLER,
	FakeStore,
	fakePayments,
	fakeServer,
	GB,
	NOW,
	PERIOD_END,
	SERVER_CENTS,
	SPARK,
	setup,
} from "./helpers/plan-addons-fakes";

describe("quotePlanAddons", () => {
	const base = {
		billing: "subscription" as const,
		location: "hel1" as const,
		memoryPeriodEnd: PERIOD_END,
		memorySubscribed: true,
		now: NOW,
		plan: SPARK,
		serversPeriodEnd: PERIOD_END,
		serversSubscribed: true,
	};
	const none = { extraMemoryGb: 0, extraServers: 0 };

	it("charges the first GB in full through a checkout", () => {
		const quote = quotePlanAddons({
			...base,
			after: { extraMemoryGb: 2, extraServers: 0 },
			before: none,
			memorySubscribed: false,
		});
		expect(quote.lines[0]?.kind).toBe("checkout");
		expect(quote.dueNowCents).toBe(2 * GB);
		expect(quote.after.monthlyCents).toBe(2 * GB);
	});

	it("charges a later GB pro rata for the rest of the period", () => {
		const quote = quotePlanAddons({
			...base,
			after: { extraMemoryGb: 2, extraServers: 0 },
			before: { extraMemoryGb: 1, extraServers: 0 },
		});
		expect(quote.lines[0]?.kind).toBe("next_invoice");
		expect(quote.dueNowCents).toBe(Math.round(GB * (15 / 30)));
	});

	it("credits a removed GB pro rata and refunds the last one", () => {
		const credit = quotePlanAddons({
			...base,
			after: { extraMemoryGb: 1, extraServers: 0 },
			before: { extraMemoryGb: 2, extraServers: 0 },
		});
		expect(credit.dueNowCents).toBe(Math.round(-GB * 0.5));
		const refund = quotePlanAddons({
			...base,
			after: none,
			before: { extraMemoryGb: 1, extraServers: 0 },
		});
		expect(refund.lines[0]?.kind).toBe("refund");
		expect(refund.dueNowCents).toBe(Math.round(-GB * 0.5));
	});

	it("prices an extra server like the plan", () => {
		const quote = quotePlanAddons({
			...base,
			after: { extraMemoryGb: 0, extraServers: 1 },
			before: none,
			serversSubscribed: false,
		});
		expect(quote.dueNowCents).toBe(SERVER_CENTS);
		expect(SERVER_CENTS).toBe(SPARK.priceMonthlyCents);
	});

	it("bills hourly memory without a charge now, and nothing when billing is off", () => {
		const hourly = quotePlanAddons({
			...base,
			after: { extraMemoryGb: 2, extraServers: 0 },
			before: none,
			billing: "usage",
		});
		expect(hourly.lines[0]?.kind).toBe("hourly");
		expect(hourly.dueNowCents).toBe(0);
		expect(hourly.hourlyCents).toBeGreaterThan(0);
		const free = quotePlanAddons({
			...base,
			after: { extraMemoryGb: 2, extraServers: 0 },
			before: none,
			billing: "free",
		});
		expect(free.lines[0]?.kind).toBe("free");
		expect(free.after.monthlyCents).toBe(0);
	});

	it("changes nothing for the same quantities", () => {
		const quote = quotePlanAddons({ ...base, after: none, before: none });
		expect(quote.lines.map((line) => line.kind)).toEqual(["none", "none"]);
		expect(quote.dueNowCents).toBe(0);
	});
});

describe("PlanAddonsService", () => {
	it("opens a checkout for the first GB and applies it only when paid", async () => {
		const { jobs, paid, service, store } = setup();
		const result = await service.apply(
			fakeServer(),
			{ acceptedDueNowCents: GB, extraMemoryGb: 1, extraServers: 0 },
			CALLER
		);
		expect(result.checkoutUrl).toBe("https://pay.test/co_1");
		expect(paid.calls).toEqual([["checkout", "extra-memory", 1]]);
		expect(store.record.extraMemoryGb).toBe(0);
		expect(store.record.memoryCheckoutId).toBe("co_1");
		expect(store.record.memoryPendingGb).toBe(1);
		expect(result.state.pendingCheckout).toBe(true);
		expect(jobs).toEqual([]);
	});

	it("refuses a new add-on checkout while the account owes an invoice", async () => {
		const unpaid = fakePayments([CALLER.id]);
		const { service, store } = setup({ payments: unpaid.payments });
		const error = await service
			.apply(
				fakeServer(),
				{ acceptedDueNowCents: GB, extraMemoryGb: 1, extraServers: 0 },
				CALLER
			)
			.catch((e: unknown) => e);
		expect((error as ApiHttpError).status).toBe(402);
		expect((error as ApiHttpError).code).toBe("payment_required");
		expect(unpaid.calls).toEqual([]);
		expect(store.record.memoryCheckoutId).toBeNull();
	});

	describe("while the account owes an invoice", () => {
		const owing = (record: ConstructorParameters<typeof FakeStore>[0]) => {
			const unpaid = fakePayments([CALLER.id]);
			const store = new FakeStore(record);
			return {
				...setup({ payments: unpaid.payments, store }),
				calls: unpaid.calls,
			};
		};
		const twoGb = {
			extraMemoryGb: 2,
			memoryPeriodEnd: PERIOD_END,
			memorySubscriptionId: "sub_m",
		};

		it("refuses more units of an add-on it already has", async () => {
			const { calls, jobs, service, store } = owing(twoGb);
			const error = await service
				.apply(
					fakeServer(),
					{
						acceptedDueNowCents: Math.round(GB * 0.5),
						extraMemoryGb: 3,
						extraServers: 0,
					},
					CALLER
				)
				.catch((e: unknown) => e);
			expect(error).toMatchObject({
				code: "payment_required",
				message: UNPAID_ACCOUNT_MESSAGE,
				status: 402,
			});
			expect(calls).toEqual([]);
			expect(jobs).toEqual([]);
			expect(store.record.extraMemoryGb).toBe(2);
		});

		it("still lowers and cancels the add-on", async () => {
			const { calls, service, store } = owing(twoGb);
			await service.apply(
				fakeServer(),
				{
					acceptedDueNowCents: Math.round(-GB * 0.5),
					extraMemoryGb: 1,
					extraServers: 0,
				},
				CALLER
			);
			await service.apply(
				fakeServer({ status: "hibernated" }),
				{
					// With the credit of the first change, which no invoice has yet.
					acceptedDueNowCents: 2 * Math.round(-GB * 0.5),
					extraMemoryGb: 0,
					extraServers: 0,
				},
				CALLER
			);
			expect(calls.map(([name]) => name)).toEqual(["setSeats", "end"]);
			expect(store.record.extraMemoryGb).toBe(0);
		});

		it("allows more of one add-on when the total goes down", async () => {
			const { calls, service, store } = owing({
				...twoGb,
				extraServers: 1,
				serversPeriodEnd: PERIOD_END,
				serversSubscriptionId: "sub_s",
			});
			await service.apply(
				fakeServer({ status: "hibernated" }),
				{
					acceptedDueNowCents:
						Math.round(GB * 0.5) + Math.round(-SERVER_CENTS * 0.5),
					extraMemoryGb: 3,
					extraServers: 0,
				},
				CALLER
			);
			expect(calls.map(([name]) => name)).toEqual(["setSeats", "end"]);
			expect(store.record).toMatchObject({ extraMemoryGb: 3, extraServers: 0 });
		});

		it("refuses hourly memory on a usage server too", async () => {
			const unpaid = fakePayments([CALLER.id]);
			const { service, store } = setup({
				mode: "usage",
				payments: unpaid.payments,
			});
			const error = await service
				.apply(
					fakeServer({ billing: { mode: "usage" } }),
					{ acceptedDueNowCents: 0, extraMemoryGb: 1, extraServers: 0 },
					CALLER
				)
				.catch((e: unknown) => e);
			expect((error as ApiHttpError).code).toBe("payment_required");
			expect(store.record.extraMemoryGb).toBe(0);
		});
	});

	it("moves the seats of a live subscription and restarts the stack", async () => {
		const store = new FakeStore({
			extraMemoryGb: 1,
			memoryPeriodEnd: PERIOD_END,
			memorySubscriptionId: "sub_m",
		});
		const { jobs, paid, service } = setup({ store });
		const due = Math.round(GB * 0.5);
		const result = await service.apply(
			fakeServer(),
			{ acceptedDueNowCents: due, extraMemoryGb: 2, extraServers: 0 },
			CALLER
		);
		expect(result.checkoutUrl).toBeNull();
		expect(paid.calls).toEqual([["setSeats", "sub_m", 2]]);
		expect(store.record.extraMemoryGb).toBe(2);
		expect(jobs).toEqual(["hibernate", "wake"]);
	});

	it("refunds the unused part and ends the subscription for the last GB", async () => {
		const store = new FakeStore({
			extraMemoryGb: 1,
			memoryPeriodEnd: PERIOD_END,
			memorySubscriptionId: "sub_m",
		});
		const { paid, service } = setup({ store });
		await service.apply(
			fakeServer({ status: "hibernated" }),
			{
				acceptedDueNowCents: Math.round(-GB * 0.5),
				extraMemoryGb: 0,
				extraServers: 0,
			},
			CALLER
		);
		expect(paid.calls).toEqual([["end", "sub_m", -Math.round(-GB * 0.5)]]);
		expect(store.record.extraMemoryGb).toBe(0);
		expect(store.record.memorySubscriptionId).toBeNull();
	});

	it("refuses a change when the confirmed amount is stale (409 quote_changed)", async () => {
		const { paid, service, store } = setup();
		const error = await service
			.apply(
				fakeServer(),
				{ acceptedDueNowCents: 1, extraMemoryGb: 1, extraServers: 0 },
				CALLER
			)
			.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(ApiHttpError);
		expect((error as ApiHttpError).status).toBe(409);
		expect((error as ApiHttpError).code).toBe("quote_changed");
		expect(paid.calls).toEqual([]);
		expect(store.record.memoryCheckoutId).toBeNull();
	});

	it("charges nothing and applies at once while billing is off", async () => {
		const { paid, service, store } = setup({ mode: "disabled" });
		const result = await service.apply(
			fakeServer({ billing: { mode: "free" } }),
			{ acceptedDueNowCents: 0, extraMemoryGb: 1, extraServers: 1 },
			CALLER
		);
		expect(paid.calls).toEqual([]);
		expect(store.record.extraMemoryGb).toBe(1);
		expect(store.record.extraServers).toBe(1);
		expect(result.state.billing).toBe("none");
		expect(result.state.monthlyCents).toBe(0);
	});

	it("bills hourly memory on usage servers and refuses extra servers there", async () => {
		const { service, store } = setup({ mode: "usage" });
		const usage = fakeServer({ billing: { mode: "usage" } });
		await service.apply(
			usage,
			{ acceptedDueNowCents: 0, extraMemoryGb: 1, extraServers: 0 },
			CALLER
		);
		expect(store.record.extraMemoryGb).toBe(1);
		const refused = await service
			.quote(usage, { extraMemoryGb: 1, extraServers: 1, removeServerIds: [] })
			.catch((e: unknown) => e);
		expect((refused as ApiHttpError).code).toBe(
			"plan_addon_needs_monthly_plan"
		);
	});

	it("refuses trials, extra servers, too much memory and one checkout for both", async () => {
		const { service } = setup();
		const codeOf = async (server: GameServerDoc, memory: number, servers = 0) =>
			(
				(await service
					.quote(server, {
						extraMemoryGb: memory,
						extraServers: servers,
						removeServerIds: [],
					})
					.catch((e: unknown) => e)) as ApiHttpError
			).code;
		expect(await codeOf(fakeServer({ trial: { active: true } }), 1)).toBe(
			"plan_addon_trial"
		);
		expect(await codeOf(fakeServer({ extraServerOf: "other" }), 1)).toBe(
			"plan_addon_extra_server"
		);
		expect(await codeOf(fakeServer(), 64)).toBe("plan_addon_limit");
		const both = await service
			.apply(
				fakeServer(),
				{
					acceptedDueNowCents: GB + SERVER_CENTS,
					extraMemoryGb: 1,
					extraServers: 1,
				},
				CALLER
			)
			.catch((e: unknown) => e);
		expect((both as ApiHttpError).code).toBe("plan_addon_one_checkout");
	});

	it("refuses while an infrastructure job runs, in a wrong status, or with starts paused", async () => {
		const busy = setup({ pendingJob: true });
		const input = {
			acceptedDueNowCents: GB,
			extraMemoryGb: 1,
			extraServers: 0,
		};
		expect(
			(
				(await busy.service
					.apply(fakeServer(), input, CALLER)
					.catch((e: unknown) => e)) as ApiHttpError
			).code
		).toBe("invalid_state");
		const stopped = setup();
		expect(
			(
				(await stopped.service
					.apply(fakeServer({ status: "deleting" }), input, CALLER)
					.catch((e: unknown) => e)) as ApiHttpError
			).code
		).toBe("invalid_state");
		const paused = setup({ startsPaused: true });
		expect(
			(
				(await paused.service
					.apply(fakeServer(), input, CALLER)
					.catch((e: unknown) => e)) as ApiHttpError
			).code
		).toBe("starts_paused");
		expect(paused.paid.calls).toEqual([]);
	});

	it("sells no extra server while starts are paused, asleep or not", async () => {
		for (const status of ["active", "hibernated"]) {
			const paused = setup({ startsPaused: true });
			const error = await paused.service
				.apply(
					fakeServer({ status }),
					{
						acceptedDueNowCents: SERVER_CENTS,
						extraMemoryGb: 0,
						extraServers: 1,
					},
					CALLER
				)
				.catch((e: unknown) => e);
			expect((error as ApiHttpError).code).toBe("starts_paused");
			expect(paused.paid.calls).toEqual([]);
		}
	});

	it("deletes exactly the extra servers a lower count names", async () => {
		const rows = [
			{ id: "a", name: "A", status: "active" },
			{ id: "b", name: "B", status: "active" },
		];
		const store = new FakeStore(
			{
				extraServers: 2,
				serversPeriodEnd: PERIOD_END,
				serversSubscriptionId: "sub_s",
			},
			rows
		);
		const { deleted, paid, service } = setup({ store });
		const due = Math.round(-SERVER_CENTS * 0.5);
		const missing = await service
			.apply(
				fakeServer(),
				{ acceptedDueNowCents: due, extraMemoryGb: 0, extraServers: 1 },
				CALLER
			)
			.catch((e: unknown) => e);
		expect((missing as ApiHttpError).status).toBe(400);
		await service.apply(
			fakeServer(),
			{
				acceptedDueNowCents: due,
				extraMemoryGb: 0,
				extraServers: 1,
				removeServerIds: ["b"],
			},
			CALLER
		);
		expect(paid.calls).toEqual([["setSeats", "sub_s", 1]]);
		expect(deleted).toEqual(["b"]);
		expect(store.record.extraServers).toBe(1);
	});

	it("leaves the suspended servers of a lapsed payment alone", async () => {
		const lapsed = () =>
			new FakeStore({ serversSubscriptionId: "sub_s" }, [
				{ id: "a", name: "A", status: "suspended" },
				{ id: "b", name: "B", status: "suspended" },
			]);
		const memory = setup({ store: lapsed() });
		await memory.service.apply(
			fakeServer(),
			{ acceptedDueNowCents: GB, extraMemoryGb: 1, extraServers: 0 },
			CALLER
		);
		expect(memory.paid.calls).toEqual([["checkout", "extra-memory", 1]]);
		expect(memory.deleted).toEqual([]);
		// Buying one of the two again names no server to delete either.
		const servers = setup({ store: lapsed() });
		await servers.service.apply(
			fakeServer(),
			{ acceptedDueNowCents: SERVER_CENTS, extraMemoryGb: 0, extraServers: 1 },
			CALLER
		);
		expect(servers.paid.calls).toEqual([["checkout", "extra-servers", 1]]);
		expect(servers.deleted).toEqual([]);
	});

	it("reports the state: prices, room and why not", async () => {
		const { service } = setup();
		const state = await service.state(fakeServer());
		expect(state.extraMemory.monthlyCentsPerGb).toBe(549);
		expect(state.extraMemory.available).toBe(true);
		expect(state.extraServers.monthlyCentsEach).toBe(SPARK.priceMonthlyCents);
		const trial = await service.state(fakeServer({ trial: { active: true } }));
		expect(trial.extraMemory.available).toBe(false);
		expect(trial.extraMemory.unavailableReason).toContain("paid plan");
	});
});
