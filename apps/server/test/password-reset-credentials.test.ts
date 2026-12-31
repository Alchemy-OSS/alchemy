import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";

import {
	type Auth,
	CLIENT_IP_HEADER,
	createAuth,
	type PasswordReplacedEvent,
	passwordChangeSigningOut,
} from "@alchemy/auth";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { SftpCredential } from "@alchemy/db/models/sftp-credential.model";
import { PASSWORD_RESET_PATH } from "@alchemy/shared/account-security";
import type { CreateApiKeyInput } from "@alchemy/shared/api-keys";
import { LEGAL_VERSION } from "@alchemy/shared/legal";
import mongoose from "mongoose";

import { ServerBus } from "../src/realtime/bus";
import { revokeAccountCredentials } from "../src/services/account-deletion";
import { ApiKeyService } from "../src/services/api-keys";
import { SftpService } from "../src/services/sftp";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/**
 * Security audit item 6: a password reset signs every session out, and the
 * credentials that work without a session (API keys, the SFTP password)
 * must stop working with it. Wired like `createServices`.
 */

let mongo: TestMongo | null = null;
let auth: Auth;
let apiKeys: ApiKeyService;
let sftp: SftpService;
const bus = new ServerBus();
const mails: { to: string; url: string }[] = [];
const replaced: PasswordReplacedEvent[] = [];
const changedKeys: string[] = [];
bus.onKeyChange((keyId) => {
	changedKeys.push(keyId);
});

const BASE = "https://api.test";
const ORIGIN = "https://app.test";
const scope = (): CreateApiKeyInput["scope"] => ({
	permissions: ["files.read"],
	serverIds: "*",
});

beforeAll(async () => {
	mongo = await startTestMongo();
	if (!mongo) {
		return;
	}
	await createDb({ DATABASE_URL: mongo.uri });
	await syncIndexes();
	apiKeys = ApiKeyService.fromAuth(() => auth);
	sftp = new SftpService({
		dnsZone: null,
		hub: {
			call: () => Promise.resolve({ closed: 0 }),
			hasFeature: () => false,
			isConnected: () => false,
		} as never,
	});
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
			onPasswordReplaced: async (event) => {
				replaced.push(event);
				await revokeAccountCredentials({ apiKeys, bus, sftp }, event.userId);
			},
			sendResetPassword: ({ url, user }) => {
				mails.push({ to: user.email, url });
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
	mails.length = 0;
	replaced.length = 0;
	changedKeys.length = 0;
	if (mongo) {
		await Promise.all(
			["user", "session", "account", "verification", "apikey", "rateLimit"].map(
				(name) => mongoose.connection.collection(name).deleteMany({})
			)
		);
		await SftpCredential.deleteMany({});
	}
});

const itMongo = mongoTest(() => mongo);

/** A tiny cookie jar over Better Auth responses. */
class Client {
	readonly cookies = new Map<string, string>();
	readonly ip: string;
	constructor(ip: string) {
		this.ip = ip;
	}

	async call(
		method: "GET" | "POST",
		path: string,
		body?: unknown
	): Promise<Response> {
		const headers = new Headers({
			[CLIENT_IP_HEADER]: this.ip,
			origin: ORIGIN,
		});
		if (this.cookies.size > 0) {
			headers.set(
				"cookie",
				[...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ")
			);
		}
		if (body !== undefined) {
			headers.set("content-type", "application/json");
		}
		const response = await auth.handler(
			new Request(path.startsWith("http") ? path : `${BASE}/api/auth${path}`, {
				body: body === undefined ? undefined : JSON.stringify(body),
				headers,
				method,
				redirect: "manual",
			})
		);
		for (const cookie of response.headers.getSetCookie()) {
			const [pair = ""] = cookie.split(";");
			const index = pair.indexOf("=");
			const name = pair.slice(0, index);
			const value = pair.slice(index + 1);
			if (value === "" || cookie.toLowerCase().includes("max-age=0")) {
				this.cookies.delete(name);
			} else {
				this.cookies.set(name, value);
			}
		}
		return response;
	}
}

async function signUp(client: Client, email: string, password: string) {
	const response = await client.call("POST", "/sign-up/email", {
		acceptTerms: true,
		email,
		name: "Ada",
		password,
		termsVersion: LEGAL_VERSION,
	});
	expect(response.status).toBe(200);
	const body = (await response.json()) as { user: { id: string } };
	return body.user.id;
}

/** Two API keys and an SFTP password for `userId`; returns the full keys. */
async function issueCredentials(userId: string): Promise<string[]> {
	const first = await apiKeys.create(userId, { name: "ci", scope: scope() });
	const second = await apiKeys.create(userId, { name: "bot", scope: scope() });
	await sftp.rotate(userId);
	expect((await apiKeys.verify(first.key)).ok).toBe(true);
	expect((await sftp.credential(userId)).exists).toBe(true);
	return [first.key, second.key];
}

async function resetPassword(email: string, newPassword: string) {
	const stranger = new Client("203.0.113.99");
	const requested = await stranger.call("POST", "/request-password-reset", {
		email,
		redirectTo: `${ORIGIN}${PASSWORD_RESET_PATH}`,
	});
	expect(requested.status).toBe(200);
	const token = new URL(mails.at(-1)?.url ?? "").pathname.split("/").at(-1);
	const reset = await stranger.call("POST", "/reset-password", {
		newPassword,
		token,
	});
	expect(reset.status).toBe(200);
}

describe("credentials after a password reset (mongo)", () => {
	itMongo(
		"a reset deletes the user's API keys and SFTP password, nobody else's",
		async () => {
			const victim = await signUp(
				new Client("203.0.113.1"),
				"ada@example.test",
				"old-password-1"
			);
			const other = await signUp(
				new Client("203.0.113.2"),
				"bob@example.test",
				"bob-password-1"
			);
			const victimKeys = await issueCredentials(victim);
			const otherKeys = await issueCredentials(other);

			await resetPassword("ada@example.test", "new-password-2");

			expect(replaced).toEqual([{ userId: victim, via: "reset" }]);
			expect(await apiKeys.list(victim)).toEqual([]);
			for (const key of victimKeys) {
				expect((await apiKeys.verify(key)).ok).toBe(false);
			}
			expect(
				await mongoose.connection
					.collection("apikey")
					.countDocuments({ referenceId: victim })
			).toBe(0);
			expect((await sftp.credential(victim)).exists).toBe(false);
			// Sockets opened with the keys are told to close.
			expect(changedKeys).toHaveLength(2);

			expect(await apiKeys.list(other)).toHaveLength(2);
			expect((await apiKeys.verify(otherKeys[0] ?? "")).ok).toBe(true);
			expect((await sftp.credential(other)).exists).toBe(true);
		}
	);

	itMongo(
		"a password change revokes them only when it signs other sessions out",
		async () => {
			const browser = new Client("203.0.113.3");
			const userId = await signUp(
				browser,
				"eve@example.test",
				"old-password-1"
			);
			const keys = await issueCredentials(userId);

			const plain = await browser.call("POST", "/change-password", {
				currentPassword: "old-password-1",
				newPassword: "mid-password-2",
			});
			expect(plain.status).toBe(200);
			expect(replaced).toEqual([]);
			expect((await apiKeys.verify(keys[0] ?? "")).ok).toBe(true);
			expect((await sftp.credential(userId)).exists).toBe(true);

			const signingOut = await browser.call("POST", "/change-password", {
				currentPassword: "mid-password-2",
				newPassword: "new-password-3",
				revokeOtherSessions: true,
			});
			expect(signingOut.status).toBe(200);
			expect(replaced).toEqual([{ userId, via: "change_password" }]);
			expect(await apiKeys.list(userId)).toEqual([]);
			expect((await apiKeys.verify(keys[0] ?? "")).ok).toBe(false);
			expect((await sftp.credential(userId)).exists).toBe(false);
		}
	);

	itMongo("a password change ends older reset links (#304)", async () => {
		const browser = new Client("203.0.113.5");
		await signUp(browser, "lee@example.test", "old-password-1");
		const requested = await browser.call("POST", "/request-password-reset", {
			email: "lee@example.test",
			redirectTo: `${ORIGIN}${PASSWORD_RESET_PATH}`,
		});
		expect(requested.status).toBe(200);
		const token = new URL(mails.at(-1)?.url ?? "").pathname.split("/").at(-1);
		const changed = await browser.call("POST", "/change-password", {
			currentPassword: "old-password-1",
			newPassword: "mid-password-2",
		});
		expect(changed.status).toBe(200);
		const reset = await new Client("203.0.113.6").call(
			"POST",
			"/reset-password",
			{ newPassword: "other-password-3", token }
		);
		expect(reset.status).toBe(400);
	});

	itMongo("a failed password change revokes nothing", async () => {
		const browser = new Client("203.0.113.4");
		const userId = await signUp(browser, "kim@example.test", "old-password-1");
		const keys = await issueCredentials(userId);
		const wrong = await browser.call("POST", "/change-password", {
			currentPassword: "not-the-password",
			newPassword: "new-password-3",
			revokeOtherSessions: true,
		});
		expect(wrong.status).toBe(400);
		expect(replaced).toEqual([]);
		expect((await apiKeys.verify(keys[0] ?? "")).ok).toBe(true);
	});
});

describe("passwordChangeSigningOut", () => {
	const session = { user: { id: "u1" } };

	test("names the user only for a successful sign-out change", () => {
		const base = {
			body: { revokeOtherSessions: true },
			context: { session },
			path: "/change-password",
		};
		expect(passwordChangeSigningOut(base)).toBe("u1");
		expect(passwordChangeSigningOut({ ...base, body: {} })).toBeNull();
		expect(
			passwordChangeSigningOut({ ...base, body: { revokeOtherSessions: "1" } })
		).toBeNull();
		expect(
			passwordChangeSigningOut({ ...base, path: "/update-user" })
		).toBeNull();
		expect(
			passwordChangeSigningOut({
				...base,
				context: { returned: new Error("INVALID_PASSWORD"), session },
			})
		).toBeNull();
	});
});
