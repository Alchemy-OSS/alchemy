import { describe, expect } from "bun:test";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";

import {
	MISSING_DEPLOY_AFTER_MS,
	queueMissingDeploys,
} from "../src/provisioner/missing-deploys";
import { adoptedAndOrdinary, idOf } from "./helpers/adopted";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * #213: a server that was queued without its deploy job (the API stopped in
 * between) gets that job from the worker's sweep, once.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [GameServer, ProvisionJob],
});

const QUEUED = { desiredState: "running", status: "queued" };
/** A moment at which a server made now has waited long enough. */
const later = () => Date.now() + MISSING_DEPLOY_AFTER_MS + 1000;

const jobsOf = async () =>
	(await ProvisionJob.find().lean().exec()).map((job) => ({
		action: job.action,
		serverId: job.serverId.toString(),
	}));

describe("queued servers without a deploy job", () => {
	itMongo("one gets its deploy job, and only once", async () => {
		const { queue } = createTestApp().deps;
		const owner = await createUser("owner");
		// The machine of an adopted server is never ordered.
		const { ordinary } = await adoptedAndOrdinary(owner.id, QUEUED);

		expect(await queueMissingDeploys(queue, later())).toBe(1);
		expect(await jobsOf()).toEqual([
			{ action: "deploy", serverId: idOf(ordinary) },
		]);
		expect(await queueMissingDeploys(queue, later())).toBe(0);
	});

	itMongo("a server queued just now is left to its own request", async () => {
		const { queue } = createTestApp().deps;
		const owner = await createUser("owner");
		await createGameServer(owner.id, QUEUED);

		expect(await queueMissingDeploys(queue)).toBe(0);
		expect(await jobsOf()).toEqual([]);
	});

	itMongo("nothing is deployed that waits for money or is off", async () => {
		const { queue } = createTestApp().deps;
		const owner = await createUser("owner");
		await createGameServer(owner.id, { ...QUEUED, status: "pending_payment" });
		await createGameServer(owner.id, { ...QUEUED, suspendedAt: new Date() });
		await createGameServer(owner.id, { ...QUEUED, desiredState: "deleted" });
		await createGameServer(owner.id, {
			...QUEUED,
			billing: { flex: { size: "small" }, mode: "free" },
		});

		expect(await queueMissingDeploys(queue, later())).toBe(0);
		expect(await jobsOf()).toEqual([]);
	});
});
