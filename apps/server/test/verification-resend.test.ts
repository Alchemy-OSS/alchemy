import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	spyOn,
	test,
} from "bun:test";

import {
	type Auth,
	CLIENT_IP_HEADER,
	createAuth,
	type VerificationEmail,
} from "@alchemy/auth";
import {
	emailVerificationOptions,
	resendOnRepeatSignUp,
	withLanding,
} from "@alchemy/auth/lib/verification";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { LEGAL_VERSION } from "@alchemy/shared/legal";
import mongoose from "mongoose";

import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";
import { waitFor } from "./helpers/wait";

/**
 * "Check your email" never dead-ends: a repeat sign-up of an unverified
 * address and a sign-in before verifying both send a new link, and the
 * public resend endpoint works without a session.
 */

const BASE = "https://api.test";
const ORIGIN = "https://app.test";
const EMAIL = "ada@example.test";

let mongo: TestMongo | null = null;
let auth: Auth;
const sent: VerificationEmail[] = [];
let ip = 0;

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
	if (mongo) {
		await Promise.all(
			["user", "session", "account", "verification", "rateLimit"].map((name) =>
				mongoose.connection.collection(name).deleteMany({})
			)
		);
	}
});

const itMongo = mongoTest(() => mongo);

/** Each call from its own IP, so Better Auth's 3 per 10 s limit stays out of the way. */
function call(path: string, body: unknown): Promise<Response> {
	ip += 1;
	return auth.handler(
		new Request(`${BASE}/api/auth${path}`, {
			body: JSON.stringify(body),
			headers: {
				[CLIENT_IP_HEADER]: `203.0.113.${ip % 250}`,
				"content-type": "application/json",
				origin: ORIGIN,
			},
			method: "POST",
		})
	);
}

function signUp(email = EMAIL) {
	return call("/sign-up/email", {
		acceptTerms: true,
		callbackURL: `${ORIGIN}/dashboard`,
		email,
		name: "Ada",
		password: "password-123",
		termsVersion: LEGAL_VERSION,
	});
}

/** The repeat sign-up mail is sent in the background. */
async function waitForMails(count: number) {
	await waitFor(() => sent.length >= count, {
		message: `${count} verification mail(s)`,
		timeoutMs: 1000,
	});
	return sent;
}

function landsOn(mail: VerificationEmail | undefined) {
	const url = new URL(mail?.url ?? "https://none.test");
	return url.searchParams.get("callbackURL");
}

describe("verification mail resend (auth instance, mongo)", () => {
	itMongo(
		"a repeat sign-up of an unverified address sends a new link",
		async () => {
			expect((await signUp()).status).toBe(200);
			expect(sent).toHaveLength(1);

			const again = await signUp();
			expect(again.status).toBe(200);
			// The same answer as a new account: no session.
			expect(((await again.json()) as { token: unknown }).token).toBeNull();
			const mails = await waitForMails(2);
			expect(mails).toHaveLength(2);
			expect(mails[1]?.user.email).toBe(EMAIL);
			expect(landsOn(mails[1])).toBe(`${ORIGIN}/dashboard`);
		}
	);

	itMongo("a verified address gets nothing on a repeat sign-up", async () => {
		await signUp();
		await mongoose.connection
			.collection("user")
			.updateOne({ email: EMAIL }, { $set: { emailVerified: true } });
		sent.length = 0;
		expect((await signUp()).status).toBe(200);
		// A later sign-up of a new address mails in the background too: once
		// that mail is in, any mail for the verified address would be as well.
		expect((await signUp("grace@example.test")).status).toBe(200);
		const mails = await waitForMails(1);
		expect(mails.map((mail) => mail.user.email)).toEqual([
			"grace@example.test",
		]);
	});

	itMongo("signing in before verifying sends a new link", async () => {
		await signUp();
		sent.length = 0;
		// The web form sends no callbackURL (it would reload the page).
		const response = await call("/sign-in/email", {
			email: EMAIL,
			password: "password-123",
		});
		expect(response.status).toBe(403);
		expect(((await response.json()) as { code: string }).code).toBe(
			"EMAIL_NOT_VERIFIED"
		);
		expect(sent).toHaveLength(1);
		// Not the API's own root: the web dashboard.
		expect(landsOn(sent[0])).toBe(`${ORIGIN}/dashboard`);
	});

	itMongo("a wrong password sends nothing", async () => {
		await signUp();
		sent.length = 0;
		const response = await call("/sign-in/email", {
			email: EMAIL,
			password: "wrong-password-1",
		});
		expect(response.status).toBe(401);
		expect(sent).toHaveLength(0);
	});

	itMongo(
		"resend without a session answers the same for any address",
		async () => {
			await signUp();
			sent.length = 0;
			const known = await call("/send-verification-email", {
				callbackURL: `${ORIGIN}/dashboard`,
				email: EMAIL,
			});
			const unknown = await call("/send-verification-email", {
				email: "nobody@example.test",
			});
			expect(known.status).toBe(200);
			expect(unknown.status).toBe(200);
			expect(await known.json()).toEqual(await unknown.json());
			expect(sent).toHaveLength(1);
			expect(sent[0]?.user.email).toBe(EMAIL);
		}
	);
});

describe("repeat sign-up resend limit", () => {
	const user = { email: "Ada@Example.test", emailVerified: false };

	test("once a minute per address, case-insensitive", async () => {
		let now = 0;
		const calls: string[] = [];
		const hook = resendOnRepeatSignUp(
			(email) => {
				calls.push(email);
				return Promise.resolve();
			},
			() => now
		);
		await hook({ user });
		await hook({ user: { ...user, email: "ada@example.test" } });
		expect(calls).toHaveLength(1);
		now = 60_000;
		await hook({ user });
		expect(calls).toHaveLength(2);
	});

	test("verified addresses are skipped", async () => {
		const calls: string[] = [];
		const hook = resendOnRepeatSignUp((email) => {
			calls.push(email);
			return Promise.resolve();
		});
		await hook({ user: { ...user, emailVerified: true } });
		expect(calls).toHaveLength(0);
	});
});

describe("verification link destination", () => {
	const link = (callback: string | null) =>
		`${BASE}/api/auth/verify-email?token=t${
			callback === null ? "" : `&callbackURL=${encodeURIComponent(callback)}`
		}`;

	test("no destination, or the API root, lands on the web dashboard", () => {
		for (const callback of [null, "/"]) {
			const url = new URL(withLanding(link(callback), `${ORIGIN}/dashboard`));
			expect(url.searchParams.get("callbackURL")).toBe(`${ORIGIN}/dashboard`);
			expect(url.searchParams.get("token")).toBe("t");
		}
	});

	test("a real destination is kept", () => {
		const url = link(`${ORIGIN}/deploy`);
		expect(withLanding(url, `${ORIGIN}/dashboard`)).toBe(url);
	});
});

describe("verification mail is not awaited", () => {
	test("a slow or failing send does not change the answer", async () => {
		const quiet = spyOn(console, "error").mockImplementation(() => undefined);
		try {
			const calls: VerificationEmail[] = [];
			const { sendVerificationEmail } = emailVerificationOptions((email) => {
				calls.push(email);
				return Promise.reject(new Error("provider down"));
			}, `${ORIGIN}/dashboard`);
			await expect(
				sendVerificationEmail({
					url: `${BASE}/api/auth/verify-email?token=t`,
					user: { email: EMAIL, name: "Ada" },
				})
			).resolves.toBeUndefined();
			expect(calls).toHaveLength(1);
			await waitFor(() => quiet.mock.calls.length > 0, {
				message: "the failure log line",
				timeoutMs: 1000,
			});
			expect(quiet).toHaveBeenCalledTimes(1);
			expect(String(quiet.mock.calls[0])).not.toContain(EMAIL);
		} finally {
			quiet.mockRestore();
		}
	});
});
