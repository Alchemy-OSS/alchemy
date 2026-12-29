import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import { closeDb, createDb } from "@alchemy/db";
import {
	type HealthReadyDto,
	HealthReadyDtoSchema,
} from "@alchemy/shared/health";
import mongoose from "mongoose";

import { createTestApp } from "./helpers/app";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/** Backup times in `/health/ready` (#122): the database, and Alchemy state only where it exists. */

const MONGO_AT = "2026-12-24T14:02:43.000Z";
const STATE_AT = "2026-12-24T13:00:00.000Z";

let mongo: TestMongo | null = null;
const itMongo = mongoTest(() => mongo);
const meta = () =>
	mongoose.connection.collection<{
		_id: string;
		lastBackupAt?: { mongo?: Date; state?: Date };
	}>("platform_meta");

beforeAll(async () => {
	mongo = await startTestMongo();
	if (mongo) {
		await createDb({ DATABASE_URL: mongo.uri });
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
		await meta().deleteMany({});
	}
});

async function ready(
	provisionerDriver: "alchemy" | "local" | "none"
): Promise<HealthReadyDto> {
	const { app } = createTestApp({ config: { provisionerDriver } });
	const response = await app.request("/health/ready");
	expect(response.status).toBe(200);
	return HealthReadyDtoSchema.parse(await response.json());
}

describe("backup times in the readiness report", () => {
	itMongo("no Alchemy state: not in use, never a backup time", async () => {
		const before = await ready("local");
		expect(before.state).toEqual({ inUse: false, kind: "local" });
		expect(before.mongo.lastBackupAt).toBeNull();
		await meta().insertOne({
			_id: "backups",
			lastBackupAt: { mongo: new Date(MONGO_AT) },
		});
		const after = await ready("local");
		expect(after.state).toEqual({ inUse: false, kind: "local" });
		expect(after.mongo.lastBackupAt).toBe(MONGO_AT);
	});

	itMongo(
		"no provisioner (#96): /health says so, no state in use",
		async () => {
			const { app } = createTestApp({
				config: { provisionerDriver: "none", startsPaused: true },
			});
			const response = await app.request("/health");
			expect(response.status).toBe(200);
			expect(await response.json()).toMatchObject({
				ok: true,
				provisioner: "none",
				startsPaused: true,
			});
			expect((await ready("none")).state).toEqual({
				inUse: false,
				kind: "local",
			});
		}
	);

	itMongo("alchemy driver: null until a state backup is recorded", async () => {
		expect((await ready("alchemy")).state).toEqual({
			inUse: true,
			kind: "local",
			lastBackupAt: null,
		});
		await meta().insertOne({
			_id: "backups",
			lastBackupAt: { state: new Date(STATE_AT) },
		});
		const report = await ready("alchemy");
		expect(report.state.lastBackupAt).toBe(STATE_AT);
		expect(report.mongo.lastBackupAt).toBeNull();
	});
});
