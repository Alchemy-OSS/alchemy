/**
 * perf-boot (1 Dec 2026), MongoDB part: a job enqueued in the worker's
 * process is announced at once (the worker claims it then) instead of
 * waiting for the next queue poll. Skipped when no mongod is available.
 */
import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { Types } from "mongoose";

import { JobQueue } from "../src/provisioner/queue";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

let mongo: TestMongo | null = null;

beforeAll(async () => {
	mongo = await startTestMongo();
	if (mongo) {
		await createDb({ DATABASE_URL: mongo.uri });
		await syncIndexes();
	}
}, 300_000);

afterAll(async () => {
	if (mongo) {
		await closeDb();
		await mongo.stop();
	}
});

beforeEach(async () => {
	if (mongo) {
		await ProvisionJob.deleteMany({});
	}
});

const itMongo = mongoTest(() => mongo);

describe("enqueue kick", () => {
	itMongo("a job that may run now is announced once", async () => {
		const queue = new JobQueue();
		let kicks = 0;
		queue.onEnqueue(() => {
			kicks += 1;
		});
		const serverId = new Types.ObjectId().toString();
		await queue.enqueue(serverId, "wake");
		expect(kicks).toBe(1);
		// The same queued action is merged into the existing job: no new kick.
		await queue.enqueue(serverId, "wake");
		expect(kicks).toBe(1);
	});

	itMongo(
		"a delayed job waits for its poll; unsubscribed listeners stay quiet",
		async () => {
			const queue = new JobQueue();
			let kicks = 0;
			const unsubscribe = queue.onEnqueue(() => {
				kicks += 1;
			});
			await queue.enqueue(new Types.ObjectId().toString(), "wake", {
				runAfter: new Date(Date.now() + 60_000),
			});
			expect(kicks).toBe(0);
			unsubscribe();
			await queue.enqueue(new Types.ObjectId().toString(), "wake");
			expect(kicks).toBe(0);
		}
	);
});
