import { beforeEach, describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { PendingRevoke } from "@alchemy/db/models/pending-revoke.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";

import { BillingService } from "../src/billing/service";
import { JobQueue } from "../src/provisioner/queue";
import { ServerBus } from "../src/realtime/bus";
import { ServerStore } from "../src/services/server-store";
import { createGameServer, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	billedApp,
	fakePolar,
	paid,
	paidOrder,
	polarState,
	resetPolar,
} from "./helpers/unpaid-plan-world";

/**
 * #211: nobody pays twice because Polar did not answer, and a payment that
 * fits no server is told to the operators.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, PendingRevoke, ProvisionJob],
});

beforeEach(resetPolar);

function alertingBilling() {
	const alerts: string[] = [];
	const billing = new BillingService({
		alert: (event) => {
			alerts.push(event.key);
			return Promise.resolve();
		},
		mode: "subscription",
		polar: fakePolar,
		products: { ember: "prod_ember" },
		queue: new JobQueue(),
		store: new ServerStore(new ServerBus(), { dnsZone: null }),
		successUrl: "https://app.test/success",
	});
	return { alerts, handlers: billing.webhookHandlers() };
}

describe("a payment that fits no server (#211)", () => {
	itMongo("is told once, however often its event comes", async () => {
		const { alerts, handlers } = alertingBilling();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, paid());
		await handlers.onOrderPaid?.(paidOrder(server, "sub_other"));
		await handlers.onOrderPaid?.(paidOrder(server, "sub_other"));
		expect(alerts).toEqual(["rejected_payment:sub_other"]);
	});

	itMongo("the server's own payment and an ended one are not", async () => {
		const { alerts, handlers } = alertingBilling();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, paid());
		await handlers.onOrderPaid?.(paidOrder(server, "sub_1"));
		polarState.subscriptionStatus = "canceled";
		await handlers.onOrderPaid?.(paidOrder(server, "sub_other"));
		expect(alerts).toEqual([]);
	});

	itMongo("one that is being ended already is not", async () => {
		const { alerts, handlers } = alertingBilling();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, paid());
		await PendingRevoke.create({
			_id: "sub_other",
			nextAttemptAt: new Date(),
			reason: "test",
		});
		await handlers.onOrderPaid?.(paidOrder(server, "sub_other"));
		expect(alerts).toEqual([]);
	});
});

describe("a checkout Polar does not answer for (#211)", () => {
	async function reopen(error: Error) {
		const t = billedApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, {
			billing: { checkoutId: "chk_old", mode: "subscription" },
			status: "pending_payment",
		});
		polarState.checkoutError = error;
		return t.request(
			owner,
			"POST",
			`/api/servers/${server._id.toString()}/checkout`
		);
	}

	itMongo("the owner is asked to try again", async () => {
		const response = await reopen(new Error("polar is down"));
		expect(response.status).toBe(502);
		expect(await response.json()).toMatchObject({
			error: { code: "billing_failed" },
		});
		expect(polarState.calls).toEqual([]);
	});

	itMongo("one Polar no longer knows is replaced", async () => {
		const gone = Object.assign(new Error("not found"), { statusCode: 404 });
		const response = await reopen(gone);
		expect(response.status).toBe(200);
		expect(polarState.calls).toEqual(["checkouts.create"]);
	});
});
