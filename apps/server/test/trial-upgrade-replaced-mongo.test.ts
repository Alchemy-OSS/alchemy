import { beforeEach, describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { PlatformLock } from "@alchemy/db/models/platform-lock.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";

import { changeServerPlan } from "../src/services/plan-change";
import { retryPendingTrialUpgrades } from "../src/services/trial-upgrade";
import { createGameServer, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	billedApp,
	paid,
	resetPolar,
	stored,
} from "./helpers/unpaid-plan-world";

/**
 * #277: a paid trial upgrade may wait for a running job. A plan the owner
 * chooses meanwhile replaces it; the waiting one never comes back.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, PlatformLock, ProvisionJob],
});

beforeEach(resetPolar);

/** A Spark server that paid for Blaze, which is not applied yet. */
async function waitingForBlaze(fields: Record<string, unknown> = {}) {
	const t = billedApp();
	const owner = await createUser("owner");
	const base = paid({ planId: "spark", status: "hibernated", ...fields });
	const server = await createGameServer(owner.id, {
		...base,
		billing: { ...base.billing, pendingUpgradePlanId: "blaze" },
	});
	return { owner, server, t };
}

describe("a trial upgrade that waits (#277)", () => {
	itMongo("is replaced by the plan the owner chooses", async () => {
		const { owner, server, t } = await waitingForBlaze();
		const path = `/api/servers/${server._id.toString()}/plan`;
		const response = await t.request(owner, "POST", path, { planId: "ember" });
		expect(response.status).toBe(200);
		const chosen = await stored(server);
		expect(chosen.planId).toBe("ember");
		expect(chosen.billing.pendingUpgradePlanId ?? null).toBeNull();

		await ProvisionJob.deleteMany({});
		expect(await retryPendingTrialUpgrades(t.deps)).toBe(0);
		expect((await stored(server)).planId).toBe("ember");
	});

	itMongo("does not apply once it was replaced", async () => {
		const { server, t } = await waitingForBlaze();
		// The sweep read the server before the owner chose another plan.
		await GameServer.updateOne(
			{ _id: server._id },
			{ $set: { "billing.pendingUpgradePlanId": null, planId: "ember" } }
		);
		await expect(
			changeServerPlan(t.deps, server, "blaze", server.userId, {
				skipBilling: true,
			})
		).rejects.toMatchObject({ code: "upgrade_replaced", status: 409 });
		expect((await stored(server)).planId).toBe("ember");
	});

	itMongo("keeps waiting while a job runs, then applies", async () => {
		const { server, t } = await waitingForBlaze({ status: "waking" });
		expect(await retryPendingTrialUpgrades(t.deps)).toBe(0);
		expect((await stored(server)).billing.pendingUpgradePlanId).toBe("blaze");
		await GameServer.updateOne(
			{ _id: server._id },
			{ $set: { status: "hibernated" } }
		);
		expect(await retryPendingTrialUpgrades(t.deps)).toBe(1);
		const applied = await stored(server);
		expect(applied.planId).toBe("blaze");
		expect(applied.billing.pendingUpgradePlanId ?? null).toBeNull();
	});
});
