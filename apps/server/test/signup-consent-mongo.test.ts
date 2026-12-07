import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { LEGAL_VERSION } from "@alchemy/shared/legal";
import mongoose from "mongoose";

import { realAuth, testConfig } from "./helpers/app";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/** Sign-up consent (v5 B6) through the real Better Auth handler. */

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
		await Promise.all([
			mongoose.connection.collection("user").deleteMany({}),
			mongoose.connection.collection("session").deleteMany({}),
		]);
	}
});

const itMongo = mongoTest(() => mongo);

describe("v5 sign-up consent (B6, real Better Auth)", () => {
	itMongo("email sign-up needs the current terms and stores them", async () => {
		const auth = realAuth(testConfig());
		const signUp = (body: Record<string, unknown>) =>
			auth.handler(
				new Request("https://api.test/api/auth/sign-up/email", {
					body: JSON.stringify({
						email: "new@example.test",
						name: "New",
						password: "correct horse battery",
						...body,
					}),
					headers: {
						"content-type": "application/json",
						origin: "https://app.test",
					},
					method: "POST",
				})
			);
		const missing = await signUp({});
		expect(missing.status).toBe(400);
		expect(await missing.json()).toMatchObject({ code: "consent_required" });
		const outdated = await signUp({
			acceptTerms: true,
			termsVersion: "2020-01-01",
		});
		expect(outdated.status).toBe(400);
		const ok = await signUp({ acceptTerms: true, termsVersion: LEGAL_VERSION });
		expect(ok.status).toBe(200);
		const row = await mongoose.connection
			.collection("user")
			.findOne({ email: "new@example.test" });
		expect(row?.termsVersion).toBe(LEGAL_VERSION);
		expect(row?.termsAcceptedAt).toBeInstanceOf(Date);
		expect(row?.acceptTerms).toBeUndefined();

		// Consent is only written by POST /api/account/consent, never through
		// Better Auth's update-user (v5 B6). That path is closed altogether
		// (DISABLED_AUTH_PATHS), so a forged write gets 404 and changes nothing.
		const cookie = (ok.headers.getSetCookie?.() ?? [])
			.map((value) => value.split(";")[0])
			.join("; ");
		const before = await mongoose.connection
			.collection("user")
			.findOne({ email: "new@example.test" });
		const forged = await auth.handler(
			new Request("https://api.test/api/auth/update-user", {
				body: JSON.stringify({ termsVersion: "2099-01-01" }),
				headers: {
					"content-type": "application/json",
					cookie,
					origin: "https://app.test",
				},
				method: "POST",
			})
		);
		expect(forged.status).toBe(404);
		const after = await mongoose.connection
			.collection("user")
			.findOne({ email: "new@example.test" });
		expect(after?.termsVersion).toBe(LEGAL_VERSION);
		expect(after?.termsAcceptedAt).toEqual(before?.termsAcceptedAt);
	});
});
