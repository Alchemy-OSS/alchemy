import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { PLANS, planVolumeGbIn } from "@alchemy/shared/plans";
import mongoose from "mongoose";

import { planCostsMore } from "../src/addons/extra-storage";
import { UNPAID_ACCOUNT_MESSAGE } from "../src/billing/account-unpaid";
import { useMemoryLeases } from "../src/lib/server-action-lock";
import { change, fakeServer, OWNER_ID } from "./helpers/plan-change-fakes";
import { memoryUnpaidInvoices } from "./helpers/unpaid-invoices";

/**
 * #17: while the owner owes an invoice, a plan change that costs more is
 * refused and one that costs the same or less is not. The check is on the
 * server's owner: the fakes call it as another member ("user-1").
 */

/** The fake server is in fsn1, a Hetzner location with its own disk sizes. */
const EMBER_GB = planVolumeGbIn("ember", "fsn1");
const SPARK_GB = planVolumeGbIn("spark", "fsn1");

// Activity writes have no database here: fail at once instead of buffering.
// The plan change lease (#64) is held in memory for the same reason.
let mongoLeases: (() => void) | null = null;
beforeAll(() => {
	mongoose.set("bufferCommands", false);
	mongoLeases = useMemoryLeases();
});
afterAll(() => {
	mongoose.set("bufferCommands", true);
	mongoLeases?.();
});

async function owed(userId = OWNER_ID) {
	const invoices = memoryUnpaidInvoices();
	await invoices.open({
		orderId: null,
		reason: "past due",
		subscriptionId: "sub_1",
		userId,
	});
	return invoices;
}

describe("a plan change while the owner owes an invoice", () => {
	it("refuses a larger plan", async () => {
		const error = await change(
			fakeServer(),
			"blaze",
			{},
			"usage",
			await owed()
		).catch((e: unknown) => e);
		expect(error).toMatchObject({
			code: "payment_required",
			message: UNPAID_ACCOUNT_MESSAGE,
			status: 402,
		});
	});

	it("allows a smaller plan", async () => {
		const { updates } = await change(
			fakeServer(),
			"spark",
			{ extraStorageGb: EMBER_GB - SPARK_GB },
			"usage",
			await owed()
		);
		expect(updates[0]?.planId).toBe("spark");
	});

	it("counts the extra storage a smaller plan needs", async () => {
		// 225 GB of extra storage costs more than the smaller plan saves.
		const disk = { volumeGb: SPARK_GB + 225, volumeId: "v" };
		const error = await change(
			fakeServer({ hetzner: disk }),
			"spark",
			{ extraStorageGb: 225 },
			"usage",
			await owed()
		).catch((e: unknown) => e);
		expect(error).toMatchObject({ code: "payment_required" });
	});

	it("compares the prices of the server's location", () => {
		// Colossus to Titan costs more in Europe and less in the US.
		const from = { extraGb: 0, plan: PLANS.colossus };
		const to = { extraGb: 0, plan: PLANS.titan };
		expect(planCostsMore("fsn1", "usage", from, to)).toBe(true);
		expect(planCostsMore("ash", "usage", from, to)).toBe(false);
		expect(planCostsMore("ash", "usage", to, from)).toBe(true);
	});

	it("ignores what another account owes, and platforms without billing", async () => {
		const other = await owed("someone-else");
		const up = await change(fakeServer(), "blaze", {}, "usage", other);
		expect(up.updates[0]?.planId).toBe("blaze");
		const free = await change(
			fakeServer({ billing: { mode: "free" } }),
			"blaze",
			{},
			"disabled",
			await owed()
		);
		expect(free.updates[0]?.planId).toBe("blaze");
	});
});
