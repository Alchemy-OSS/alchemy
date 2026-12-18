import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";

import {
	type AccountAuthEvent,
	type Auth,
	CLIENT_IP_HEADER,
	createAuth,
	type PasswordReplacedEvent,
	type VerificationEmail,
} from "@alchemy/auth";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { PASSWORD_RESET_PATH } from "@alchemy/shared/account-security";
import { LEGAL_VERSION } from "@alchemy/shared/legal";
import mongoose from "mongoose";

import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";
import { waitFor } from "./helpers/wait";

/**
 * #87: verifying an account whose sign-up repeated before the address was
 * verified resets the credentials set before then (password, sessions,
 * passkeys) and lands on the set-password page. A single sign-up verifies
 * and signs in as before.
 */

const BASE = "https://api.test";
const ORIGIN = "https://app.test";

let mongo: TestMongo | null = null;
let auth: Auth;
const sent: VerificationEmail[] = [];
const replaced: PasswordReplacedEvent[] = [];
const events: AccountAuthEvent[] = [];
let ip = 0;
let mailbox = 0;

beforeAll(async () => {
	mongo = await startTestMongo();
	if (!mongo) {
		return;
	}
	await createDb({ DATABASE_URL: mongo.uri });
	await syncIndexes();
	auth = createAuth(
		{
			BETTER_AUTH_SECRET: "s".repeat(32),
			BETTER_AUTH_URL: BASE,
			CORS_ORIGIN: ORIGIN,
			POLAR_SUCCESS_URL: `${ORIGIN}/success`,
		},
		mongoose.connection.getClient().db(),
		{
			nodeEnv: "test",
			onAccountEvent: (event) => {
				events.push(event);
			},
			onPasswordReplaced: (event) => {
				replaced.push(event);
			},
			sendVerificationEmail: (email) => {
				sent.push(email);
				return Promise.resolve();
			},
		}
	);
}, 300_000);

afterAll(async () => {
	if (mongo) {
		await closeDb();
		await mongo.stop();
	}
});

beforeEach(async () => {
	sent.length = 0;
	replaced.length = 0;
	events.length = 0;
	if (mongo) {
		await Promise.all(
			[
				"user",
				"session",
				"account",
				"verification",
				"passkey",
				"rateLimit",
			].map((name) => mongoose.connection.collection(name).deleteMany({}))
		);
	}
});

const itMongo = mongoTest(() => mongo);

/** A new address per test (the repeat sign-up mail is limited per address). */
function newEmail(): string {
	mailbox += 1;
	return `ada${mailbox}@example.test`;
}

function nextIp(): string {
	ip += 1;
	return `203.0.113.${ip % 250}`;
}

function call(path: string, body: unknown): Promise<Response> {
	return auth.handler(
		new Request(`${BASE}/api/auth${path}`, {
			body: JSON.stringify(body),
			headers: {
				[CLIENT_IP_HEADER]: nextIp(),
				"content-type": "application/json",
				origin: ORIGIN,
			},
			method: "POST",
		})
	);
}

function signUp(email: string, password: string) {
	return call("/sign-up/email", {
		acceptTerms: true,
		callbackURL: `${ORIGIN}/dashboard`,
		email,
		name: "Ada",
		password,
		termsVersion: LEGAL_VERSION,
	});
}

function signIn(email: string, password: string) {
	return call("/sign-in/email", { email, password });
}

function open(url: string): Promise<Response> {
	return auth.handler(
		new Request(url, { headers: { [CLIENT_IP_HEADER]: nextIp() } })
	);
}

function userRow(email: string) {
	return mongoose.connection.collection("user").findOne({ email });
}

async function mailsFor(email: string, count: number) {
	return await waitFor(
		() => {
			const mine = sent.filter((mail) => mail.user.email === email);
			return mine.length >= count ? mine : null;
		},
		{ message: `${count} verification mail(s)`, timeoutMs: 2000 }
	);
}

function sessionCookie(response: Response): string | null {
	const cookies = response.headers.getSetCookie?.() ?? [];
	return cookies.find((cookie) => cookie.includes("session_token=")) ?? null;
}

describe("#87 verification after a repeat sign-up (auth instance, mongo)", () => {
	itMongo(
		"a single sign-up verifies, signs in and keeps its password",
		async () => {
			const email = newEmail();
			expect((await signUp(email, "first-password-1")).status).toBe(200);
			const [mail] = await mailsFor(email, 1);
			const verified = await open(mail?.url ?? "");
			expect(verified.status).toBe(302);
			expect(verified.headers.get("location")).toBe(`${ORIGIN}/dashboard`);
			expect(sessionCookie(verified)).not.toBeNull();
			const row = await userRow(email);
			expect(row?.emailVerified).toBe(true);
			expect(row?.repeatSignUpAt ?? null).toBeNull();
			expect((await signIn(email, "first-password-1")).status).toBe(200);
			expect(replaced).toHaveLength(0);
		}
	);

	itMongo(
		"after a repeat sign-up, verification drops the earlier password and asks for a new one",
		async () => {
			const email = newEmail();
			expect((await signUp(email, "first-password-1")).status).toBe(200);
			const repeat = await signUp(email, "second-password-2");
			expect(repeat.status).toBe(200);
			const mails = await mailsFor(email, 2);
			expect((await userRow(email))?.repeatSignUpAt).toBeInstanceOf(Date);

			const verified = await open(mails[1]?.url ?? "");
			expect(verified.status).toBe(302);
			const location = new URL(verified.headers.get("location") ?? "");
			expect(`${location.origin}${location.pathname}`).toBe(
				`${ORIGIN}${PASSWORD_RESET_PATH}`
			);
			const token = location.searchParams.get("token");
			expect(token).toBeTruthy();
			// Nobody is signed in by the link.
			expect(sessionCookie(verified)).toBeNull();

			const row = await userRow(email);
			expect(row?.emailVerified).toBe(true);
			expect(row?.repeatSignUpAt ?? null).toBeNull();
			// Neither password works; the stored one is gone.
			expect((await signIn(email, "first-password-1")).status).toBe(401);
			expect((await signIn(email, "second-password-2")).status).toBe(401);
			expect(replaced).toEqual([
				{ userId: String(row?._id), via: "verification" },
			]);
			expect(events.map((event) => event.type)).toEqual([
				"account.password_changed",
			]);

			// The set-password page takes the token and the new password works.
			const reset = await call("/reset-password", {
				newPassword: "mailbox-password-3",
				token,
			});
			expect(reset.status).toBe(200);
			expect((await signIn(email, "mailbox-password-3")).status).toBe(200);
			expect((await signIn(email, "first-password-1")).status).toBe(401);
		}
	);

	itMongo(
		"the first sign-up's link resets too once the sign-up repeated",
		async () => {
			const email = newEmail();
			await signUp(email, "first-password-1");
			await signUp(email, "second-password-2");
			const [first] = await mailsFor(email, 2);
			const verified = await open(first?.url ?? "");
			expect(verified.status).toBe(302);
			expect(verified.headers.get("location")).toStartWith(
				`${ORIGIN}${PASSWORD_RESET_PATH}?token=`
			);
			expect((await signIn(email, "first-password-1")).status).toBe(401);
		}
	);

	itMongo(
		"sessions and passkeys of the account are revoked at verification",
		async () => {
			const email = newEmail();
			await signUp(email, "first-password-1");
			await signUp(email, "second-password-2");
			const mails = await mailsFor(email, 2);
			const row = await userRow(email);
			const userId = row?._id;
			const db = mongoose.connection;
			const later = new Date(Date.now() + 3_600_000);
			await db.collection("session").insertOne({
				createdAt: new Date(),
				expiresAt: later,
				token: "earlier-session-token",
				updatedAt: new Date(),
				userId,
			});
			await db.collection("passkey").insertOne({
				counter: 0,
				createdAt: new Date(),
				credentialID: "earlier-credential",
				deviceType: "singleDevice",
				publicKey: "key",
				userId,
			});
			const verified = await open(mails[1]?.url ?? "");
			expect(verified.status).toBe(302);
			expect(await db.collection("session").countDocuments({ userId })).toBe(0);
			expect(await db.collection("passkey").countDocuments({ userId })).toBe(0);
		}
	);

	itMongo("a repeat sign-up is not visible in the answer", async () => {
		const email = newEmail();
		const first = await signUp(email, "first-password-1");
		const again = await signUp(email, "second-password-2");
		expect(again.status).toBe(first.status);
		const body = (await again.json()) as {
			token: unknown;
			user: Record<string, unknown>;
		};
		expect(body.token).toBeNull();
		expect(body.user.repeatSignUpAt).toBeUndefined();
	});

	itMongo("the mark cannot be set or cleared by the client", async () => {
		const email = newEmail();
		const response = await call("/sign-up/email", {
			acceptTerms: true,
			email,
			name: "Ada",
			password: "first-password-1",
			repeatSignUpAt: "2026-01-01T00:00:00.000Z",
			termsVersion: LEGAL_VERSION,
		});
		expect(response.status).toBe(400);
		expect(await userRow(email)).toBeNull();
	});
});
