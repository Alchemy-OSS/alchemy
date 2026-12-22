import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import { type Auth, CLIENT_IP_HEADER, createAuth } from "@alchemy/auth";
import {
	PASSKEY_CONFIRM_LIMIT,
	PASSKEY_SIGN_IN_LIMIT,
} from "@alchemy/auth/lib/passkeys";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import {
	PASSKEY_CONFIRM_PATH,
	PASSKEY_ERROR_CODES,
	PASSKEY_LIMIT,
	PASSKEY_NAME_MAX,
	PASSKEY_PATHS,
	PasskeyListSchema,
} from "@alchemy/shared/account-security";
import { LEGAL_VERSION } from "@alchemy/shared/legal";
import mongoose from "mongoose";

import { recordAccountAuthEvent } from "../src/services/account-security";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";
import { PasskeyDevice } from "./helpers/passkey-device";
import { waitFor } from "./helpers/wait";

const BASE = "https://api.test";
const ORIGIN = "https://app.test";
const PASSWORD = "old-password-1";
const ADA = "ada@example.test";

let mongo: TestMongo | null = null;
let auth: Auth;
const mails: { change: string; to: string }[] = [];
const itMongo = mongoTest(() => mongo);
const collection = (name: string) => mongoose.connection.collection(name);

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
			accountEmails: {
				emailChangeNotice: () => Promise.resolve(),
				emailChangeVerify: () => Promise.resolve(),
				passkeyChanged: ({ change, user }) => {
					mails.push({ change, to: user.email });
					return Promise.resolve();
				},
				passwordChanged: () => Promise.resolve(),
				twoStepChanged: () => Promise.resolve(),
			},
			nodeEnv: "test",
			onAccountEvent: recordAccountAuthEvent,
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
	mails.length = 0;
	if (mongo) {
		await Promise.all(
			[
				"user",
				"session",
				"account",
				"verification",
				"rateLimit",
				"passkey",
				"twoFactor",
			].map((name) => collection(name).deleteMany({}))
		);
		await ActivityLog.deleteMany({});
	}
});

interface Answer {
	body: Record<string, unknown> | null;
	code: string | null;
	status: number;
}

let lastIp = 0;

/** A browser: its own address (rate limits are per address) and cookies. */
class Client {
	private readonly cookies = new Map<string, string>();
	private readonly ip: string;

	constructor() {
		lastIp += 1;
		this.ip = `203.0.113.${lastIp}`;
	}

	async call(path: string, body?: unknown): Promise<Answer> {
		const response = await auth.handler(
			new Request(`${BASE}/api/auth${path}`, {
				body: body === undefined ? undefined : JSON.stringify(body),
				headers: {
					[CLIENT_IP_HEADER]: this.ip,
					cookie: [...this.cookies].map((pair) => pair.join("=")).join("; "),
					origin: ORIGIN,
					...(body === undefined ? {} : { "content-type": "application/json" }),
				},
				method: body === undefined ? "GET" : "POST",
			})
		);
		for (const cookie of response.headers.getSetCookie()) {
			const [pair = ""] = cookie.split(";");
			const index = pair.indexOf("=");
			this.cookies.set(pair.slice(0, index), pair.slice(index + 1));
		}
		const text = await response.text();
		const parsed = text ? JSON.parse(text) : null;
		return {
			body: parsed,
			code: parsed?.code ?? null,
			status: response.status,
		};
	}

	confirm(password = PASSWORD) {
		return this.call(PASSKEY_CONFIRM_PATH, { password });
	}

	/** The browser half of adding one; the password comes first. */
	async add(device: PasskeyDevice, name: string | undefined = "Laptop") {
		const options = await this.call(PASSKEY_PATHS.registerOptions);
		if (options.status !== 200) {
			return options;
		}
		return this.call(PASSKEY_PATHS.verifyRegistration, {
			name,
			response: device.register(String(options.body?.challenge)),
		});
	}

	async signIn(device: PasskeyDevice) {
		const options = await this.call(PASSKEY_PATHS.signInOptions);
		return this.call(PASSKEY_PATHS.signIn, {
			response: device.signIn(String(options.body?.challenge)),
		});
	}

	async list() {
		return PasskeyListSchema.parse(
			(await this.call(PASSKEY_PATHS.list)).body ?? []
		);
	}

	async email(): Promise<string | null> {
		const { body } = await this.call("/get-session?disableCookieCache=true");
		return (body as { user: { email: string } } | null)?.user.email ?? null;
	}
}

async function signUp(email = ADA) {
	const client = new Client();
	const { body, status } = await client.call("/sign-up/email", {
		acceptTerms: true,
		email,
		name: "Ada",
		password: PASSWORD,
		termsVersion: LEGAL_VERSION,
	});
	expect(status).toBe(200);
	return { client, userId: (body as { user: { id: string } }).user.id };
}

/** An account with one passkey. */
async function withPasskey() {
	const account = await signUp();
	const device = new PasskeyDevice(ORIGIN);
	await account.client.confirm();
	expect((await account.client.add(device)).status).toBe(200);
	return { ...account, device };
}

describe("passkeys", () => {
	itMongo("one added after the password signs in on its own", async () => {
		const { client, device, userId } = await withPasskey();
		const [row] = await client.list();
		expect(row).toMatchObject({ backedUp: false, name: "Laptop" });

		const browser = new Client();
		expect((await browser.signIn(device)).status).toBe(200);
		expect(await browser.email()).toBe(ADA);

		expect(await waitFor(() => mails[0])).toEqual({ change: "added", to: ADA });
		await waitFor(async () => {
			const rows = await ActivityLog.find({ userId }).lean();
			return (
				rows.some((entry) => entry.type === "account.passkey_added") &&
				rows.some((entry) => entry.metadata?.method === "passkey")
			);
		});
	});

	itMongo("takes the place of the two-factor code too", async () => {
		const { device, userId } = await withPasskey();
		await collection("user").updateOne(
			{ _id: new mongoose.Types.ObjectId(userId) },
			{ $set: { twoFactorEnabled: true } }
		);
		const browser = new Client();
		await browser.signIn(device);
		expect(await browser.email()).toBe(ADA);
	});

	itMongo("needs the password, once for every change", async () => {
		const { client } = await signUp();
		const refused = { code: PASSKEY_ERROR_CODES.confirmationRequired };
		expect(await client.add(new PasskeyDevice(ORIGIN))).toMatchObject(refused);
		expect((await client.confirm("not-my-password")).code).toBe(
			"INVALID_PASSWORD"
		);
		expect(await client.add(new PasskeyDevice(ORIGIN))).toMatchObject(refused);

		await client.confirm();
		expect((await client.add(new PasskeyDevice(ORIGIN))).status).toBe(200);
		expect(await client.add(new PasskeyDevice(ORIGIN))).toMatchObject(refused);
		const [row] = await client.list();
		expect(
			await client.call(PASSKEY_PATHS.delete, { id: row?.id })
		).toMatchObject(refused);
	});

	itMongo("the password counts only here and for a few minutes", async () => {
		const { client } = await signUp();
		const other = new Client();
		await other.call("/sign-in/email", { email: ADA, password: PASSWORD });
		await client.confirm();
		expect((await other.add(new PasskeyDevice(ORIGIN))).code).toBe(
			PASSKEY_ERROR_CODES.confirmationRequired
		);
		await collection("verification").updateMany(
			{},
			{ $set: { expiresAt: new Date(Date.now() - 1000) } }
		);
		expect((await client.add(new PasskeyDevice(ORIGIN))).code).toBe(
			PASSKEY_ERROR_CODES.confirmationRequired
		);
	});

	itMongo("an old session is fine right after its password", async () => {
		const { client } = await signUp();
		await collection("session").updateMany(
			{},
			{ $set: { createdAt: new Date(Date.now() - 3 * 86_400_000) } }
		);
		await client.confirm();
		expect((await client.add(new PasskeyDevice(ORIGIN))).status).toBe(200);
	});

	itMongo("without a password the sign-in has to be recent", async () => {
		const { client } = await signUp();
		await collection("account").deleteMany({});
		expect((await client.confirm()).code).toBe(
			PASSKEY_ERROR_CODES.passwordNotSet
		);
		expect((await client.add(new PasskeyDevice(ORIGIN))).status).toBe(200);
		await collection("session").updateMany(
			{},
			{ $set: { createdAt: new Date(Date.now() - 3 * 86_400_000) } }
		);
		expect((await client.add(new PasskeyDevice(ORIGIN))).code).toBe(
			"SESSION_NOT_FRESH"
		);
	});

	itMongo("a device that did not check the person is refused", async () => {
		const { client, device } = await withPasskey();
		const careless = new PasskeyDevice(ORIGIN);
		careless.verified = false;
		await client.confirm();
		expect((await client.add(careless)).status).toBe(400);
		expect(await client.list()).toHaveLength(1);

		device.verified = false;
		const browser = new Client();
		expect((await browser.signIn(device)).status).toBeGreaterThanOrEqual(400);
		expect(await browser.email()).toBeNull();
	});

	itMongo("asks the device for that check at sign-in", async () => {
		await signUp();
		const { body } = await new Client().call(PASSKEY_PATHS.signInOptions);
		expect(body?.userVerification).toBe("required");
		expect(body?.allowCredentials ?? []).toEqual([]);
	});

	itMongo(
		"another site's answer and an unknown device get nowhere",
		async () => {
			const { client } = await withPasskey();
			await client.confirm();
			const elsewhere = new PasskeyDevice("https://evil.test");
			expect((await client.add(elsewhere)).status).toBeGreaterThanOrEqual(400);
			const browser = new Client();
			const unknown = await browser.signIn(new PasskeyDevice(ORIGIN));
			expect(unknown.status).toBeGreaterThanOrEqual(400);
			for (const id of [{ $ne: null }, 1, null]) {
				const odd = await browser.call(PASSKEY_PATHS.signIn, {
					response: { id },
				});
				expect(odd.status).toBe(400);
			}
			expect(await browser.email()).toBeNull();
		}
	);

	itMongo("names and the number of passkeys are limited", async () => {
		const { client, userId } = await withPasskey();
		await client.confirm();
		for (const name of [" ", "x".repeat(PASSKEY_NAME_MAX + 1)]) {
			expect((await client.add(new PasskeyDevice(ORIGIN), name)).code).toBe(
				PASSKEY_ERROR_CODES.invalidName
			);
		}
		await collection("passkey").insertMany(
			Array.from({ length: PASSKEY_LIMIT - 1 }, (_, index) => ({
				backedUp: false,
				counter: 0,
				createdAt: new Date(),
				credentialID: `filler-${index}`,
				deviceType: "singleDevice",
				publicKey: "key",
				userId: new mongoose.Types.ObjectId(userId),
			}))
		);
		expect((await client.add(new PasskeyDevice(ORIGIN))).code).toBe(
			PASSKEY_ERROR_CODES.limitReached
		);
	});

	itMongo("a deleted passkey no longer signs in", async () => {
		const { client, device } = await withPasskey();
		const [row] = await client.list();
		await client.call(PASSKEY_PATHS.rename, {
			id: row?.id,
			name: "Old laptop",
		});
		expect((await client.list())[0]?.name).toBe("Old laptop");
		await client.confirm();
		const gone = await client.call(PASSKEY_PATHS.delete, { id: row?.id });
		expect(gone.status).toBe(200);
		expect(await client.list()).toEqual([]);
		const browser = new Client();
		await browser.signIn(device);
		expect(await browser.email()).toBeNull();
		await waitFor(() => mails.some((mail) => mail.change === "deleted"));
	});

	itMongo("nobody can touch another account's passkey", async () => {
		const { client } = await withPasskey();
		const [row] = await client.list();
		const eve = await signUp("eve@example.test");
		await eve.client.confirm();
		for (const [path, body] of [
			[PASSKEY_PATHS.delete, { id: row?.id }],
			[PASSKEY_PATHS.rename, { id: row?.id, name: "Mine" }],
		] as const) {
			expect((await eve.client.call(path, body)).status).toBeGreaterThanOrEqual(
				400
			);
		}
		expect(await client.list()).toHaveLength(1);
		expect((await client.list())[0]?.name).toBe("Laptop");
	});

	itMongo("password and sign-in tries are limited", async () => {
		const { client } = await signUp();
		for (let i = 0; i < PASSKEY_CONFIRM_LIMIT.max; i += 1) {
			expect((await client.confirm("wrong")).status).toBe(400);
		}
		expect((await client.confirm()).status).toBe(429);

		const browser = new Client();
		for (let i = 0; i < PASSKEY_SIGN_IN_LIMIT.max; i += 1) {
			expect((await browser.call(PASSKEY_PATHS.signInOptions)).status).toBe(
				200
			);
		}
		expect((await browser.call(PASSKEY_PATHS.signInOptions)).status).toBe(429);
	});
});
