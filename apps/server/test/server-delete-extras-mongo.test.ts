import { beforeEach, describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import type { Types } from "mongoose";

import { ApiHttpError } from "../src/lib/errors";
import { requestServerDeletion } from "../src/services/server-delete";
import { createGameServer, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	calls,
	DAY,
	paidServer,
	resetPolarCalls,
	testApp,
} from "./helpers/plan-addon-polar-fakes";

/**
 * INFO-1: deleting a server with extra servers meters the main server and
 * every extra server before any subscription is cancelled or revoked and
 * before anything is deleted; a failed meter leaves everything in place.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, ProvisionJob],
});

beforeEach(resetPolarCalls);

async function world() {
	const app = testApp();
	const owner = await createUser("owner");
	const main = await paidServer(owner, {
		extraServers: 1,
		serversSubscriptionId: "sub_srv",
	});
	const extra = await createGameServer(owner.id, {
		billing: { mode: "usage" },
		extraServerOf: main._id.toString(),
		planId: "spark",
		status: "active",
	});
	return { app, extra, main };
}

const noWait = () => Promise.resolve();

describe("server deletion with extra servers (MongoDB)", () => {
	itMongo("every server is metered before billing is touched", async () => {
		const { app, extra, main } = await world();
		const metered: string[] = [];
		const meter = (id: Types.ObjectId) => {
			metered.push(id.toString());
			calls.push({ args: { id: id.toString() }, method: "meter" });
			return Promise.resolve();
		};
		await requestServerDeletion(app.deps, main, null, "deleted", {
			meter,
			sleep: noWait,
		});
		expect(metered[0]).toBe(extra._id.toString());
		const methods = calls.map((call) => call.method);
		const firstRevoke = methods.indexOf("subscriptions.revoke");
		expect(firstRevoke).toBeGreaterThan(methods.indexOf("meter"));
		const deleted = await GameServer.findById(extra._id).lean();
		expect(deleted?.status).toBe("deleting");
	});

	itMongo(
		"a failed meter of an extra server cancels and deletes nothing",
		async () => {
			const { app, extra, main } = await world();
			const error = await requestServerDeletion(
				app.deps,
				main,
				null,
				"deleted",
				{
					meter: (id) =>
						id.equals(extra._id)
							? Promise.reject(new Error("mongo down"))
							: Promise.resolve(),
					sleep: noWait,
				}
			).catch((caught: unknown) => caught);
			expect(error).toBeInstanceOf(ApiHttpError);
			expect((error as ApiHttpError).code).toBe("usage_meter_failed");
			expect(calls.map((call) => call.method)).not.toContain(
				"subscriptions.revoke"
			);
			const [mainAfter, extraAfter] = await Promise.all([
				GameServer.findById(main._id).lean(),
				GameServer.findById(extra._id).lean(),
			]);
			expect(mainAfter?.status).toBe("hibernated");
			expect(extraAfter?.status).toBe("active");
			expect(await ProvisionJob.countDocuments({})).toBe(0);
		}
	);

	itMongo("an add-on that still owes ends with its period", async () => {
		const app = testApp();
		const owner = await createUser("owner");
		const periodEnd = new Date(Date.now() + 10 * DAY);
		const main = await paidServer(owner, {
			extraMemoryGb: 4,
			memoryPeriodEnd: periodEnd,
			memorySubscriptionId: "sub_mem",
			memoryWaitingCents: 900,
			memoryWaitingUntil: periodEnd,
		});
		await requestServerDeletion(app.deps, main, null, "deleted", {
			sleep: noWait,
		});
		const ofAddon = calls.filter(({ args }) => args.id === "sub_mem");
		expect(ofAddon).toEqual([
			{
				args: {
					id: "sub_mem",
					subscriptionUpdate: { cancelAtPeriodEnd: true },
				},
				method: "subscriptions.update",
			},
		]);
	});
});
