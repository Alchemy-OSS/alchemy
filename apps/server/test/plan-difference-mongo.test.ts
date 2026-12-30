import { beforeEach, describe, expect, test } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { PendingRevoke } from "@alchemy/db/models/pending-revoke.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";

import {
	planDifferenceFields,
	planDifferenceWaits,
} from "../src/billing/plan-difference";
import { drainPendingRevokes } from "../src/billing/revoke-outbox";
import { createGameServer, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	billedApp,
	fakePolar,
	paid,
	paidOrder,
	polarState,
	resetPolar,
	stored,
	type TestApp,
} from "./helpers/unpaid-plan-world";

/**
 * #218: the difference of a larger plan goes on the next invoice, so the
 * subscription of a deleted server ends after that invoice, not before it.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, PendingRevoke, ProvisionJob],
});

beforeEach(resetPolar);

const HOUR_MS = 60 * 60_000;

/** A paid server moved to another plan through the API. */
async function changed(from: string, to: string) {
	const t = billedApp();
	const owner = await createUser("owner");
	const server = await createGameServer(
		owner.id,
		paid({ planId: from, status: "hibernated" })
	);
	const response = await t.request(
		owner,
		"POST",
		`/api/servers/${server._id.toString()}/plan`,
		{ planId: to }
	);
	expect(response.status).toBe(200);
	polarState.calls.length = 0;
	return { server, t };
}

const cancel = async (
	t: TestApp,
	server: Awaited<ReturnType<typeof createGameServer>>
) => t.deps.billing.cancel(await stored(server));

describe("a plan change that is not invoiced yet (#218)", () => {
	itMongo("the subscription ends with its period", async () => {
		const { server, t } = await changed("ember", "blaze");
		await cancel(t, server);
		expect(polarState.calls).toEqual(["subscriptions.update"]);

		// Polar tells about the change: the deleted server's last invoice stays.
		await GameServer.updateOne(
			{ _id: server._id },
			{ $set: { status: "deleted" } }
		);
		const order = paidOrder(server, "sub_1") as { data: object };
		await t.deps.billing.webhookHandlers().onOrderPaid?.({
			...order,
			data: { ...order.data, productId: "prod_blaze" },
		} as never);
		expect(polarState.calls).toEqual(["subscriptions.update"]);
	});

	itMongo("a smaller plan and an unchanged one end at once", async () => {
		const { server, t } = await changed("blaze", "ember");
		await cancel(t, server);
		expect(polarState.calls).toEqual(["subscriptions.revoke"]);
	});

	itMongo("a failed call is tried again in the same way", async () => {
		const { server, t } = await changed("ember", "blaze");
		const { update } = fakePolar.subscriptions;
		fakePolar.subscriptions.update = () => Promise.reject(new Error("503"));
		try {
			await cancel(t, server);
		} finally {
			fakePolar.subscriptions.update = update;
		}
		const ended = await drainPendingRevokes(
			{ alert: () => Promise.resolve(), polar: fakePolar },
			new Date(Date.now() + HOUR_MS)
		);
		expect(ended).toEqual(["sub_1"]);
		expect(polarState.calls).toEqual(["subscriptions.update"]);
	});

	test("it only counts for its subscription and until its invoice", () => {
		const now = new Date("2030-01-10T00:00:00.000Z");
		const billing = {
			currentPeriodEnd: new Date("2030-02-01T00:00:00.000Z"),
			subscriptionId: "sub_1",
		};
		const fields = planDifferenceFields(billing, now);
		const planDifference = fields["billing.planDifference"] as {
			subscriptionId: string;
			until: Date;
		};
		const marked = { ...billing, planDifference };
		expect(planDifferenceWaits(marked, now)).toBe(true);
		expect(planDifferenceWaits(billing, now)).toBe(false);
		expect(
			planDifferenceWaits({ ...marked, subscriptionId: "sub_2" }, now)
		).toBe(false);
		expect(
			planDifferenceWaits(marked, new Date("2030-02-03T00:00:00.000Z"))
		).toBe(false);
	});
});
