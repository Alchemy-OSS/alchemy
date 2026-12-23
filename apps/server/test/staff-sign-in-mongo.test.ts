import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import { type Auth, CLIENT_IP_HEADER, createAuth } from "@alchemy/auth";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import {
	StaffCodes,
	StaffPolicy,
	StaffProof,
	StaffUsedCode,
} from "@alchemy/db/models/staff-sign-in.model";
import {
	clearStaffMethods,
	proveSession,
	sessionProof,
} from "@alchemy/db/staff-store";
import {
	EMAIL_CHANGE_PATH,
	PASSKEY_CONFIRM_PATH,
	PASSKEY_PATHS,
} from "@alchemy/shared/account-security";
import { LEGAL_VERSION } from "@alchemy/shared/legal";
import {
	ConfirmRequiredDetailsSchema,
	RecoveryCodesDtoSchema,
	STAFF_ACTIONS,
	STAFF_ERROR_CODES,
	STAFF_RECOVERY_CODE_COUNT,
	STEP_UP_ATTEMPTS,
	STEP_UP_ERROR_CODES,
	STEP_UP_PATHS,
	StaffStatusDtoSchema,
} from "@alchemy/shared/staff-sign-in";
import mongoose from "mongoose";

import { recordAccountAuthEvent } from "../src/services/account-security";
import { createStaffSignIn } from "../src/services/staff-sign-in";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";
import { PasskeyDevice } from "./helpers/passkey-device";
import { base32Decode, totp } from "./helpers/totp";
import { waitFor } from "./helpers/wait";

/**
 * Admin sign-in (#119) through the real Better Auth instance: what proves a
 * session, the ways to confirm, and an admin's changes to their own ways in.
 */

const BASE = "https://api.test";
const ORIGIN = "https://app.test";
const PASSWORD = "old-password-1";
const ADMIN = "ops@example.test";
const WRONG_CODE = "WRONG-CODE-0000";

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
	const quiet = () => Promise.resolve();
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
				emailChangeNotice: quiet,
				emailChangeVerify: quiet,
				passkeyChanged: quiet,
				passwordChanged: quiet,
				twoStepChanged: ({ change, user }) => {
					mails.push({ change, to: user.email });
					return Promise.resolve();
				},
			},
			nodeEnv: "test",
			onAccountEvent: recordAccountAuthEvent,
			staff: { adminEmails: new Set([ADMIN]) },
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
		await Promise.all([
			...[
				"user",
				"session",
				"account",
				"verification",
				"rateLimit",
				"passkey",
				"twoFactor",
			].map((name) => collection(name).deleteMany({})),
			...[ActivityLog, StaffCodes, StaffPolicy, StaffProof, StaffUsedCode].map(
				(model) => model.collection.deleteMany({})
			),
		]);
	}
});

let lastIp = 0;

/** A browser: its own address (rate limits are per address) and cookies. */
class Client {
	private readonly cookies = new Map<string, string>();
	private readonly ip: string;

	constructor() {
		lastIp += 1;
		this.ip = `198.18.0.${lastIp}`;
	}

	/** The signed session token, as the bearer plugin takes it. */
	token(): string {
		const found = [...this.cookies].find(([name]) =>
			name.endsWith("session_token")
		);
		return decodeURIComponent(found?.[1] ?? "");
	}

	async call(path: string, body?: unknown, bearer?: string) {
		const response = await auth.handler(
			new Request(`${BASE}/api/auth${path}`, {
				body: body === undefined ? undefined : JSON.stringify(body),
				headers: {
					[CLIENT_IP_HEADER]: this.ip,
					cookie: [...this.cookies].map((pair) => pair.join("=")).join("; "),
					origin: ORIGIN,
					...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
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
			body: parsed as Record<string, unknown> | null,
			code: (parsed?.code ?? null) as string | null,
			status: response.status,
		};
	}

	async status() {
		return StaffStatusDtoSchema.parse(
			(await this.call(STEP_UP_PATHS.status)).body
		);
	}

	async sessionId(): Promise<string> {
		const { body } = await this.call("/get-session?disableCookieCache=true");
		return (body as { session: { id: string } }).session.id;
	}

	password(email = ADMIN) {
		return this.call("/sign-in/email", { email, password: PASSWORD });
	}

	/** The browser half of adding a passkey, after the password. */
	async addPasskey(device: PasskeyDevice) {
		await this.call(PASSKEY_CONFIRM_PATH, { password: PASSWORD });
		const options = await this.call(PASSKEY_PATHS.registerOptions);
		if (options.status !== 200) {
			return options;
		}
		return this.call(PASSKEY_PATHS.verifyRegistration, {
			name: "Laptop",
			response: device.register(String(options.body?.challenge)),
		});
	}

	async signInWithPasskey(device: PasskeyDevice) {
		const options = await this.call(PASSKEY_PATHS.signInOptions);
		return this.call(PASSKEY_PATHS.signIn, {
			response: device.signIn(String(options.body?.challenge)),
		});
	}

	async confirmPasskey(device: PasskeyDevice, action?: string) {
		const options = await this.call(STEP_UP_PATHS.passkeyOptions, {});
		return this.call(STEP_UP_PATHS.passkeyVerify, {
			action,
			response: device.signIn(String(options.body?.challenge)),
		});
	}

	recovery(code: string, action?: string) {
		return this.call(STEP_UP_PATHS.recovery, { action, code });
	}
}

/** How the API answers this browser in the admin area: "ok", or the code. */
async function adminArea(client: Client, userId: string): Promise<string> {
	const sessionId = await client.sessionId();
	const { assertAdmin } = createStaffSignIn({ adminEmails: new Set([ADMIN]) });
	return assertAdmin({
		principal: { keyId: null, scope: null, sessionId, userId },
		user: { email: ADMIN, id: userId },
	}).then(
		() => "ok",
		(error: { code?: unknown }) => String(error.code)
	);
}

async function signUp(email: string) {
	const client = new Client();
	const { body, status } = await client.call("/sign-up/email", {
		acceptTerms: true,
		email,
		name: "Ops",
		password: PASSWORD,
		termsVersion: LEGAL_VERSION,
	});
	expect(status).toBe(200);
	const userId = (body as { user: { id: string } }).user.id;
	await collection("user").updateOne(
		{ _id: new mongoose.Types.ObjectId(userId) },
		{ $set: { emailVerified: true } }
	);
	return { client, userId };
}

/** An admin whose only method is a passkey. */
async function passkeyAdmin() {
	const account = await signUp(ADMIN);
	const device = new PasskeyDevice(ORIGIN);
	expect((await account.client.addPasskey(device)).status).toBe(200);
	return { ...account, device };
}

async function addAuthenticator(client: Client) {
	const enabled = await client.call("/two-factor/enable", {
		password: PASSWORD,
	});
	const { backupCodes, totpURI } = enabled.body as {
		backupCodes: string[];
		totpURI: string;
	};
	const secret = base32Decode(
		new URL(totpURI).searchParams.get("secret") ?? ""
	);
	const code = totp(secret);
	expect((await client.call("/two-factor/verify-totp", { code })).status).toBe(
		200
	);
	/** A code as if the used ones were from long ago. */
	const nextCode = async () => {
		await StaffUsedCode.deleteMany({});
		return totp(secret);
	};
	return { backupCodes, firstCode: code, nextCode };
}

/** An admin whose only method is an authenticator app. */
async function authenticatorAdmin() {
	const account = await signUp(ADMIN);
	return { ...account, ...(await addAuthenticator(account.client)) };
}

describe("admin sign-in", () => {
	itMongo("the first passkey proves the session and gives codes", async () => {
		const { client } = await passkeyAdmin();
		expect(await client.status()).toMatchObject({
			methods: { authenticator: false, passkey: true },
			proven: true,
			recoveryCodesLeft: 0,
			staff: true,
		});
		// Right after the first method the codes need no second confirmation.
		const created = await client.call(STEP_UP_PATHS.recoveryCodes, {});
		const { codes } = RecoveryCodesDtoSchema.parse(created.body);
		expect(new Set(codes).size).toBe(STAFF_RECOVERY_CODE_COUNT);
		expect((await client.status()).recoveryCodesLeft).toBe(codes.length);
		// Only once: another set asks.
		const again = await client.call(STEP_UP_PATHS.recoveryCodes, {});
		expect(again.code).toBe(STAFF_ERROR_CODES.confirmRequired);
		// Hashes only.
		const stored = JSON.stringify(await StaffCodes.find().lean());
		expect(codes.some((code) => stored.includes(code))).toBe(false);
		await waitFor(() => mails.some((mail) => mail.change === "codes"));
	});

	itMongo("changes to the ways in come from the app", async () => {
		const { userId } = await passkeyAdmin();
		const admin = new Client();
		await admin.password();
		const token = admin.token();
		const { client: customer } = await signUp("player@example.test");
		await customer.call(PASSKEY_CONFIRM_PATH, { password: PASSWORD });
		const row = await collection("passkey").findOne({});
		const changes: [path: string, body?: unknown][] = [
			["/two-factor/enable", { password: PASSWORD }],
			["/two-factor/disable", { password: PASSWORD }],
			["/two-factor/generate-backup-codes", { password: PASSWORD }],
			["/two-factor/verify-totp", { code: "000000" }],
			[EMAIL_CHANGE_PATH, { newEmail: "new@example.test", password: PASSWORD }],
			[PASSKEY_PATHS.registerOptions],
			[PASSKEY_PATHS.verifyRegistration, { name: "Laptop", response: {} }],
			[PASSKEY_PATHS.delete, { id: String(row?._id) }],
		];
		for (const client of [new Client(), customer]) {
			const who = await client.call(
				"/get-session?disableCookieCache=true",
				undefined,
				token
			);
			expect((who.body as { user: { id: string } }).user.id).toBe(userId);
			for (const [path, body] of changes) {
				const answer = await client.call(path, body, token);
				expect([path, answer.code]).toEqual([path, "COOKIE_SESSION_REQUIRED"]);
			}
		}
		expect(await collection("passkey").countDocuments()).toBe(1);
		expect(await collection("twoFactor").countDocuments()).toBe(0);
	});

	itMongo("a password alone does not prove a session", async () => {
		const { device, userId } = await passkeyAdmin();
		const byPassword = new Client();
		await byPassword.password();
		expect((await byPassword.status()).proven).toBe(false);

		const byPasskey = new Client();
		await byPasskey.signInWithPasskey(device);
		expect((await byPasskey.status()).proven).toBe(true);
		// Signing in opens the area; it is not a confirmation.
		const sessionId = await byPasskey.sessionId();
		expect(await sessionProof({ sessionId, userId })).toEqual({
			proven: true,
			recent: false,
		});
	});

	itMongo("a passkey confirms, one answer per question", async () => {
		const { device, userId } = await passkeyAdmin();
		const client = new Client();
		await client.password();
		expect((await client.confirmPasskey(device)).status).toBe(200);
		const sessionId = await client.sessionId();
		expect(await sessionProof({ sessionId, userId })).toEqual({
			proven: true,
			recent: true,
		});

		const options = await client.call(STEP_UP_PATHS.passkeyOptions, {});
		const response = device.signIn(String(options.body?.challenge));
		const first = await client.call(STEP_UP_PATHS.passkeyVerify, { response });
		expect(first.status).toBe(200);
		const replay = await client.call(STEP_UP_PATHS.passkeyVerify, { response });
		expect(replay.code).toBe(STEP_UP_ERROR_CODES.failed);
		// A passkey of nobody.
		const other = await client.confirmPasskey(new PasskeyDevice(ORIGIN));
		expect(other.code).toBe(STEP_UP_ERROR_CODES.failed);
		await waitFor(async () => {
			const types = (await ActivityLog.find({ userId }).lean()).map(
				(row) => row.type
			);
			return (
				types.includes("account.identity_confirmed") &&
				types.includes("account.identity_check_failed")
			);
		});
	});

	itMongo("an authenticator code works once", async () => {
		const { client, firstCode, nextCode } = await authenticatorAdmin();
		expect((await client.status()).proven).toBe(true);
		const reused = await client.call(STEP_UP_PATHS.totp, { code: firstCode });
		expect(reused.code).toBe(STEP_UP_ERROR_CODES.codeUsed);

		const laptop = new Client();
		await laptop.password();
		const code = await nextCode();
		const signedIn = await laptop.call("/two-factor/verify-totp", { code });
		expect(signedIn.status).toBe(200);
		expect((await laptop.status()).proven).toBe(true);
		// Used up by the sign-in: neither a confirmation nor a sign-in.
		expect((await client.call(STEP_UP_PATHS.totp, { code })).code).toBe(
			STEP_UP_ERROR_CODES.codeUsed
		);
		const phone = new Client();
		await phone.password();
		expect((await phone.call("/two-factor/verify-totp", { code })).code).toBe(
			STEP_UP_ERROR_CODES.codeUsed
		);
		await waitFor(() => mails.some((mail) => mail.change === "enabled"));
	});

	itMongo("a trusted device still has to prove itself", async () => {
		const { nextCode } = await authenticatorAdmin();
		const laptop = new Client();
		await laptop.password();
		await laptop.call("/two-factor/verify-totp", {
			code: await nextCode(),
			trustDevice: true,
		});
		await laptop.call("/sign-out", {});
		expect((await laptop.password()).body?.twoFactorRedirect).toBeUndefined();
		expect((await laptop.status()).proven).toBe(false);
		const confirmed = await laptop.call(STEP_UP_PATHS.totp, {
			code: await nextCode(),
		});
		expect(confirmed.status).toBe(200);
		expect((await laptop.status()).proven).toBe(true);
	});

	itMongo("a backup code of the authenticator works once", async () => {
		const { backupCodes, client } = await authenticatorAdmin();
		const [backup = ""] = backupCodes;
		expect((await client.recovery(backup)).status).toBe(200);
		expect((await client.recovery(backup)).code).toBe(
			STEP_UP_ERROR_CODES.failed
		);
		expect((await client.status()).recoveryCodesLeft).toBe(
			backupCodes.length - 1
		);
	});

	itMongo("own recovery codes work once, however they are typed", async () => {
		const { client } = await passkeyAdmin();
		const created = await client.call(STEP_UP_PATHS.recoveryCodes, {});
		const [code = ""] = RecoveryCodesDtoSchema.parse(created.body).codes;
		const browser = new Client();
		await browser.password();
		const typed = code.toLowerCase().replaceAll("-", " ");
		const tries = await Promise.all([
			browser.recovery(typed),
			browser.recovery(code),
		]);
		expect(tries.filter(({ status }) => status === 200)).toHaveLength(1);
		expect((await browser.status()).proven).toBe(true);
	});

	itMongo("wrong codes lock the check for a while", async () => {
		const { client } = await passkeyAdmin();
		const created = await client.call(STEP_UP_PATHS.recoveryCodes, {});
		const [code = ""] = RecoveryCodesDtoSchema.parse(created.body).codes;
		for (let i = 0; i < STEP_UP_ATTEMPTS.max; i += 1) {
			expect((await client.recovery(WRONG_CODE)).code).toBe(
				STEP_UP_ERROR_CODES.failed
			);
		}
		// The right one too, and from every session of the account.
		const other = new Client();
		await other.password();
		for (const browser of [client, other]) {
			const locked = await browser.recovery(code);
			expect(locked).toMatchObject({
				code: STEP_UP_ERROR_CODES.locked,
				status: 429,
			});
		}
		await StaffCodes.updateMany({}, { $set: { windowEndsAt: new Date(0) } });
		expect((await other.recovery(code)).status).toBe(200);
	});

	itMongo("every change to the own ways in asks, once each", async () => {
		const { client, device } = await passkeyAdmin();
		// The first method did not leave a confirmation for these.
		const second = new PasskeyDevice(ORIGIN);
		const refused = await client.addPasskey(second);
		expect(refused.code).toBe(STAFF_ERROR_CODES.confirmRequired);
		expect(ConfirmRequiredDetailsSchema.parse(refused.body?.details)).toEqual({
			action: STAFF_ACTIONS.addPasskey,
			methods: { authenticator: false, passkey: true },
		});
		// A confirmation of the 30 minute kind, or of another action, is not it.
		await client.confirmPasskey(device);
		await client.confirmPasskey(device, STAFF_ACTIONS.deletePasskey);
		expect((await client.addPasskey(second)).code).toBe(
			STAFF_ERROR_CODES.confirmRequired
		);
		await client.confirmPasskey(device, STAFF_ACTIONS.addPasskey);
		expect((await client.addPasskey(second)).status).toBe(200);
		expect((await client.addPasskey(new PasskeyDevice(ORIGIN))).code).toBe(
			STAFF_ERROR_CODES.confirmRequired
		);
		// The same for an authenticator, the address and a password-only tab.
		const stolen = new Client();
		await stolen.password();
		for (const [path, action] of [
			["/two-factor/enable", STAFF_ACTIONS.enableTwoFactor],
			["/two-factor/disable", STAFF_ACTIONS.disableTwoFactor],
			["/two-factor/generate-backup-codes", STAFF_ACTIONS.newBackupCodes],
		] as const) {
			const answer = await stolen.call(path, { password: PASSWORD });
			expect(answer.code).toBe(STAFF_ERROR_CODES.confirmRequired);
			expect(answer.body?.details).toMatchObject({ action });
		}
	});

	itMongo("turning the authenticator off asks and is mailed", async () => {
		const { client, nextCode } = await authenticatorAdmin();
		const off = () =>
			client.call("/two-factor/disable", { password: PASSWORD });
		expect((await off()).code).toBe(STAFF_ERROR_CODES.confirmRequired);
		await client.call(STEP_UP_PATHS.totp, {
			action: STAFF_ACTIONS.disableTwoFactor,
			code: await nextCode(),
		});
		const before = await client.sessionId();
		expect((await off()).status).toBe(200);
		expect(await waitFor(() => mails.at(-1)?.change === "disabled")).toBe(true);
		// In a new session, which goes on where the old one was.
		expect(await client.sessionId()).not.toBe(before);
		expect(await client.status()).toMatchObject({
			methods: { authenticator: false },
			proven: true,
		});
	});

	itMongo("an authenticator is turned off only when it is on", async () => {
		const off = (browser: Client) =>
			browser.call("/two-factor/disable", { password: PASSWORD });
		const { client, userId } = await signUp(ADMIN);
		expect((await off(client)).code).toBe("TWO_FACTOR_NOT_ENABLED");
		expect((await client.status()).proven).toBe(false);

		await client.addPasskey(new PasskeyDevice(ORIGIN));
		await clearStaffMethods(userId);
		const again = new Client();
		await again.password();
		expect((await off(again)).code).toBe("TWO_FACTOR_NOT_ENABLED");
		expect((await again.status()).proven).toBe(false);
		expect(await StaffProof.countDocuments()).toBe(0);
	});

	itMongo("after a first passkey other browsers confirm with it", async () => {
		const { client, userId } = await signUp(ADMIN);
		const other = new Client();
		await other.password();
		await proveSession({ sessionId: await other.sessionId(), userId });
		const device = new PasskeyDevice(ORIGIN);
		expect((await client.addPasskey(device)).status).toBe(200);
		expect(await adminArea(client, userId)).toBe("ok");
		expect((await client.call(STEP_UP_PATHS.recoveryCodes, {})).status).toBe(
			200
		);
		expect(await adminArea(other, userId)).toBe(
			STAFF_ERROR_CODES.confirmRequired
		);
		expect((await other.confirmPasskey(device)).status).toBe(200);
		expect(await adminArea(other, userId)).toBe("ok");
	});

	itMongo("after a first authenticator other browsers confirm", async () => {
		const { client, userId } = await signUp(ADMIN);
		const other = new Client();
		await other.password();
		await proveSession({ sessionId: await other.sessionId(), userId });
		const { nextCode } = await addAuthenticator(client);
		expect(await adminArea(client, userId)).toBe("ok");
		expect(await adminArea(other, userId)).toBe(
			STAFF_ERROR_CODES.confirmRequired
		);
		const code = await nextCode();
		expect((await other.call(STEP_UP_PATHS.totp, { code })).status).toBe(200);
		expect(await adminArea(other, userId)).toBe("ok");
		// A second method changes nothing for a browser that confirmed.
		await client.call(STEP_UP_PATHS.totp, {
			action: STAFF_ACTIONS.addPasskey,
			code: await nextCode(),
		});
		const added = await client.addPasskey(new PasskeyDevice(ORIGIN));
		expect(added.status).toBe(200);
		expect(await adminArea(other, userId)).toBe("ok");
	});

	itMongo("after one is taken away other browsers confirm", async () => {
		const { client, nextCode, userId } = await authenticatorAdmin();
		const confirm = async (browser: Client, action?: string) =>
			browser.call(STEP_UP_PATHS.totp, { action, code: await nextCode() });
		await confirm(client, STAFF_ACTIONS.addPasskey);
		const device = new PasskeyDevice(ORIGIN);
		expect((await client.addPasskey(device)).status).toBe(200);
		const other = new Client();
		await other.signInWithPasskey(device);
		expect(await adminArea(other, userId)).toBe("ok");

		const row = await collection("passkey").findOne({});
		await client.call(PASSKEY_CONFIRM_PATH, { password: PASSWORD });
		await confirm(client, STAFF_ACTIONS.deletePasskey);
		const removed = await client.call(PASSKEY_PATHS.delete, {
			id: String(row?._id),
		});
		expect(removed.status).toBe(200);
		expect(await adminArea(client, userId)).toBe("ok");
		expect(await adminArea(other, userId)).toBe(
			STAFF_ERROR_CODES.confirmRequired
		);
		expect((await confirm(other)).status).toBe(200);
		expect(await adminArea(other, userId)).toBe("ok");

		await confirm(client, STAFF_ACTIONS.disableTwoFactor);
		const off = await client.call("/two-factor/disable", {
			password: PASSWORD,
		});
		expect(off.status).toBe(200);
		expect((await client.status()).proven).toBe(true);
		expect((await other.status()).proven).toBe(false);
	});

	itMongo("one confirmation is for one change", async () => {
		const { client, nextCode } = await authenticatorAdmin();
		const newCodes = (password = PASSWORD) =>
			client.call("/two-factor/generate-backup-codes", { password });
		await client.call(STEP_UP_PATHS.totp, {
			action: STAFF_ACTIONS.newBackupCodes,
			code: await nextCode(),
		});
		// A wrong password changes nothing, so it uses nothing up.
		expect((await newCodes("not-the-password")).status).toBe(400);
		const both = await Promise.all([newCodes(), newCodes()]);
		expect(both.map(({ status }) => status).sort()).toEqual([200, 403]);
	});

	itMongo("a sign-in takes an own recovery code, once", async () => {
		const { backupCodes, client, nextCode } = await authenticatorAdmin();
		const newCodes = async () => {
			await client.call(STEP_UP_PATHS.totp, {
				action: STAFF_ACTIONS.newRecoveryCodes,
				code: await nextCode(),
			});
			const created = await client.call(STEP_UP_PATHS.recoveryCodes, {});
			return RecoveryCodesDtoSchema.parse(created.body).codes;
		};
		const signIn = async (code: string) => {
			const browser = new Client();
			await browser.password();
			const answer = await browser.call("/two-factor/verify-backup-code", {
				code,
			});
			return { answer, browser };
		};
		const [first = "", second = "", third = ""] = await newCodes();
		const typed = first.toLowerCase().replaceAll("-", " ");
		const signedIn = await signIn(typed);
		expect(signedIn.answer.status).toBe(200);
		expect(await signedIn.browser.status()).toMatchObject({
			proven: true,
			recoveryCodesLeft: STAFF_RECOVERY_CODE_COUNT - 1 + backupCodes.length,
		});
		for (const code of [first, WRONG_CODE, "2222-2222-2222-2222"]) {
			expect((await signIn(code)).answer.status).toBe(401);
		}
		const both = await Promise.all([signIn(second), signIn(second)]);
		expect(
			both.filter(({ answer }) => answer.status === 200).length
		).toBeLessThanOrEqual(1);

		// Not lost when the sign-in is locked for a while...
		const lock = (lockedUntil: Date | null) =>
			collection("twoFactor").updateMany({}, { $set: { lockedUntil } });
		await lock(new Date(Date.now() + 60_000));
		expect((await signIn(third)).answer.status).toBe(429);
		await lock(null);
		expect((await client.status()).recoveryCodesLeft).toBeGreaterThanOrEqual(
			STAFF_RECOVERY_CODE_COUNT - 2 + backupCodes.length
		);
		// ...until a new set replaces it.
		const [fresh = ""] = await newCodes();
		expect((await client.status()).recoveryCodesLeft).toBe(
			STAFF_RECOVERY_CODE_COUNT + backupCodes.length
		);
		expect((await signIn(third)).answer.status).toBe(401);
		expect((await signIn(fresh)).answer.status).toBe(200);
	});

	itMongo("nothing changes for everyone else", async () => {
		const { client } = await signUp("player@example.test");
		expect(await client.status()).toMatchObject({
			proven: false,
			staff: false,
		});
		for (let i = 0; i < 2; i += 1) {
			const added = await client.addPasskey(new PasskeyDevice(ORIGIN));
			expect(added.status).toBe(200);
		}
		expect((await client.recovery(WRONG_CODE)).code).toBe(
			STEP_UP_ERROR_CODES.notStaff
		);
		expect(await StaffProof.countDocuments()).toBe(0);
		expect((await new Client().call(STEP_UP_PATHS.status)).status).toBe(401);
	});
});
