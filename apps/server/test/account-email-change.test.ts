import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import {
	type AccountAuthEvent,
	type Auth,
	CLIENT_IP_HEADER,
	createAuth,
} from "@alchemy/auth";
import { EMAIL_CHANGE_LIMIT } from "@alchemy/auth/lib/email-change";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import {
	ACCOUNT_SECURITY_PATH,
	EMAIL_CHANGE_CONFIRM_PATH,
	EMAIL_CHANGE_PATH,
	PASSWORD_RESET_PATH,
	SECURITY_OPTIONS_PATH,
} from "@alchemy/shared/account-security";
import { LEGAL_VERSION } from "@alchemy/shared/legal";
import mongoose from "mongoose";

import { recordAccountAuthEvent } from "../src/services/account-security";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";
import { waitFor } from "./helpers/wait";

const BASE = "https://api.test";
const ORIGIN = "https://app.test";
const PASSWORD = "old-password-1";
const NEW_PASSWORD = "new-password-2";
const OLD_EMAIL = "ada@example.test";
const NEW_EMAIL = "ada.new@example.test";
const LANDING = `${ORIGIN}${ACCOUNT_SECURITY_PATH}?emailChange=`;

interface Mail {
	kind: "link" | "notice" | "password" | "reset";
	to: string;
	url?: string;
}

let mongo: TestMongo | null = null;
let auth: Auth;
/** The same accounts on a deployment that cannot send mail. */
let authWithoutMail: Auth;
const mails: Mail[] = [];
const events: AccountAuthEvent[] = [];
let noticeFails = false;
let lastIp = 0;

function createTestAuth(withMail: boolean): Auth {
	return createAuth(
		{
			BETTER_AUTH_SECRET: "s".repeat(32),
			BETTER_AUTH_URL: BASE,
			CORS_ORIGIN: ORIGIN,
			POLAR_SUCCESS_URL: `${ORIGIN}/success`,
		},
		mongoose.connection.getClient().db(),
		{
			accountEmails: withMail
				? {
						emailChangeNotice: ({ user }) => {
							mails.push({ kind: "notice", to: user.email });
							return noticeFails
								? Promise.reject(new Error("mail is down"))
								: Promise.resolve();
						},
						emailChangeVerify: ({ to, url }) => {
							mails.push({ kind: "link", to, url });
							return Promise.resolve();
						},
						passkeyChanged: () => Promise.resolve(),
						passwordChanged: ({ user }) => {
							mails.push({ kind: "password", to: user.email });
							return Promise.resolve();
						},
						twoStepChanged: () => Promise.resolve(),
					}
				: undefined,
			nodeEnv: "test",
			onAccountEvent: async (event) => {
				events.push(event);
				await recordAccountAuthEvent(event);
			},
			sendResetPassword: ({ url, user }) => {
				mails.push({ kind: "reset", to: user.email, url });
				return Promise.resolve();
			},
		}
	);
}

beforeAll(async () => {
	mongo = await startTestMongo();
	if (!mongo) {
		return;
	}
	await createDb({ DATABASE_URL: mongo.uri });
	await syncIndexes();
	auth = createTestAuth(true);
	authWithoutMail = createTestAuth(false);
}, 300_000);

afterAll(async () => {
	if (mongo) {
		await closeDb();
		await mongo.stop();
	}
});

beforeEach(async () => {
	mails.length = 0;
	events.length = 0;
	noticeFails = false;
	if (mongo) {
		await Promise.all(
			["user", "session", "account", "verification", "rateLimit"].map((name) =>
				mongoose.connection.collection(name).deleteMany({})
			)
		);
		await ActivityLog.deleteMany({});
	}
});

const itMongo = mongoTest(() => mongo);

/** A browser: its own address (rate limits are per address) and cookies. */
class Client {
	readonly cookies = new Map<string, string>();
	private readonly ip: string;

	constructor() {
		lastIp += 1;
		this.ip = `203.0.113.${lastIp}`;
	}

	async call(
		method: "GET" | "POST",
		path: string,
		body?: unknown,
		instance: Auth = auth
	): Promise<Response> {
		const headers = new Headers({
			[CLIENT_IP_HEADER]: this.ip,
			origin: ORIGIN,
		});
		headers.set(
			"cookie",
			[...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ")
		);
		if (body !== undefined) {
			headers.set("content-type", "application/json");
		}
		const response = await instance.handler(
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
			const value = pair.slice(index + 1);
			if (value === "" || cookie.toLowerCase().includes("max-age=0")) {
				this.cookies.delete(pair.slice(0, index));
			} else {
				this.cookies.set(pair.slice(0, index), value);
			}
		}
		return response;
	}

	/** The status and the error code (null when there is none). */
	async post(path: string, body: unknown, instance?: Auth) {
		const response = await this.call("POST", path, body, instance);
		const parsed = (await response.json()) as { code?: string } | null;
		return { code: parsed?.code ?? null, status: response.status };
	}

	async open(url: string) {
		return (await this.call("GET", url)).headers.get("location");
	}

	/** The signed-in address, as the (cached) session cookie tells it. */
	async email(): Promise<string | null> {
		const response = await this.call("GET", "/get-session");
		const body = (await response.json()) as { user: { email: string } } | null;
		return body?.user.email ?? null;
	}
}

async function signUp(email = OLD_EMAIL) {
	const client = new Client();
	const response = await client.call("POST", "/sign-up/email", {
		acceptTerms: true,
		email,
		name: "Ada",
		password: PASSWORD,
		termsVersion: LEGAL_VERSION,
	});
	expect(response.status).toBe(200);
	const { user } = (await response.json()) as { user: { id: string } };
	return { client, userId: user.id };
}

function signIn(email: string, password: string) {
	return new Client().post("/sign-in/email", { email, password });
}

function request(client: Client, newEmail = NEW_EMAIL, password = PASSWORD) {
	return client.post(EMAIL_CHANGE_PATH, { newEmail, password });
}

/** Mails go out after the answer: wait for the `count`th of a kind. */
function mailOf(kind: Mail["kind"], count = 1): Promise<Mail> {
	return waitFor(() => mails.filter((mail) => mail.kind === kind)[count - 1]);
}

async function linkOf(count = 1): Promise<string> {
	return (await mailOf("link", count)).url ?? "";
}

describe("account email change", () => {
	itMongo("tells what the account can change", async () => {
		const { client, userId } = await signUp();
		const options = async (instance?: Auth) =>
			(
				await client.call("GET", SECURITY_OPTIONS_PATH, undefined, instance)
			).json();
		expect(await options()).toEqual({ emailChange: true, hasPassword: true });
		expect(await options(authWithoutMail)).toEqual({
			emailChange: false,
			hasPassword: true,
		});
		await mongoose.connection
			.collection("account")
			.deleteMany({ userId: new mongoose.Types.ObjectId(userId) });
		expect(await options()).toEqual({ emailChange: true, hasPassword: false });
		expect((await request(client)).code).toBe("PASSWORD_NOT_SET");

		const stranger = new Client();
		const refused = await stranger.call("GET", SECURITY_OPTIONS_PATH);
		expect(refused.status).toBe(401);
		expect((await request(stranger)).status).toBe(401);
	});

	itMongo(
		"changes the address only once the link in the new inbox is opened",
		async () => {
			const { client, userId } = await signUp();
			expect(await request(client, "  Ada.New@Example.test ")).toEqual({
				code: null,
				status: 200,
			});
			expect((await mailOf("notice")).to).toBe(OLD_EMAIL);
			const link = await mailOf("link");
			expect(link.to).toBe(NEW_EMAIL);
			expect(link.url).toStartWith(
				`${BASE}/api/auth${EMAIL_CHANGE_CONFIRM_PATH}?token=`
			);
			// Nothing has changed yet.
			expect(await client.email()).toBe(OLD_EMAIL);
			expect((await signIn(NEW_EMAIL, PASSWORD)).status).toBe(401);

			expect(await client.open(link.url ?? "")).toBe(`${LANDING}done`);
			// The browser that asked stays signed in and sees the new address.
			expect(await client.email()).toBe(NEW_EMAIL);
			expect((await signIn(NEW_EMAIL, PASSWORD)).status).toBe(200);
			expect((await signIn(OLD_EMAIL, PASSWORD)).status).toBe(401);
			const user = await mongoose.connection
				.collection("user")
				.findOne({ email: NEW_EMAIL });
			expect(user?.emailVerified).toBe(true);

			// Once only.
			expect(await client.open(link.url ?? "")).toBe(`${LANDING}invalid`);

			const audit = await ActivityLog.find({ serverId: null, userId }).lean();
			const types = audit.map((entry) => entry.type);
			expect(types).toContain("account.email_change_requested");
			expect(types).toContain("account.email_changed");
			const token = new URL(link.url ?? "").searchParams.get("token") ?? "";
			const secret = token.split(".")[1] ?? "";
			expect(secret.length).toBeGreaterThan(20);
			expect(JSON.stringify([audit, events])).not.toContain(secret);
		}
	);

	itMongo("keeps only the link's hash", async () => {
		const { client } = await signUp();
		await request(client);
		const token = new URL(await linkOf()).searchParams.get("token") ?? "";
		const rows = await mongoose.connection
			.collection("verification")
			.find({})
			.toArray();
		expect(rows).toHaveLength(1);
		expect(JSON.stringify(rows)).not.toContain(token.split(".")[1] ?? "?");
	});

	itMongo("refuses a wrong password and the address it has", async () => {
		const { client } = await signUp();
		expect((await request(client, NEW_EMAIL, "wrong-password")).code).toBe(
			"INVALID_PASSWORD"
		);
		expect((await request(client, OLD_EMAIL.toUpperCase())).code).toBe(
			"EMAIL_UNCHANGED"
		);
		expect(mails).toHaveLength(0);
		expect(events.map((event) => event.type)).not.toContain(
			"account.email_change_requested"
		);
	});

	itMongo("does not tell that an address has an account", async () => {
		await signUp(NEW_EMAIL);
		const { client } = await signUp();
		const taken = await request(client);
		expect(taken).toEqual({ code: null, status: 200 });
		await mailOf("notice");
		// A second change, to a free address: its link is the only one.
		expect(await request(client, "free@example.test")).toEqual(taken);
		expect((await mailOf("link")).to).toBe("free@example.test");
		expect(mails.filter((mail) => mail.kind === "link")).toHaveLength(1);
	});

	itMongo("stops when the address was taken in the meantime", async () => {
		const { client } = await signUp();
		await request(client);
		const link = await linkOf();
		await signUp(NEW_EMAIL);
		expect(await client.open(link)).toBe(`${LANDING}invalid`);
		expect(await client.email()).toBe(OLD_EMAIL);
	});

	itMongo("a newer request turns the older link off", async () => {
		const { client } = await signUp();
		await request(client);
		const first = await linkOf();
		await request(client, "other@example.test");
		const second = await linkOf(2);
		expect(await client.open(first)).toBe(`${LANDING}invalid`);
		expect(await client.open(second)).toBe(`${LANDING}done`);
		expect(await client.email()).toBe("other@example.test");
	});

	itMongo("a made-up link changes nothing, not even the real one", async () => {
		const { client, userId } = await signUp();
		await request(client);
		const link = await linkOf();
		const confirm = `${BASE}/api/auth${EMAIL_CHANGE_CONFIRM_PATH}?token=`;
		for (const token of ["x", `${userId}.x`, `${userId}.`]) {
			expect(await new Client().open(`${confirm}${token}`)).toBe(
				`${LANDING}invalid`
			);
		}
		expect(await client.open(link)).toBe(`${LANDING}done`);
	});

	itMongo("a link older than an hour changes nothing", async () => {
		const { client } = await signUp();
		await request(client);
		const link = await linkOf();
		await mongoose.connection
			.collection("verification")
			.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
		expect(await client.open(link)).toBe(`${LANDING}invalid`);
		expect(await client.email()).toBe(OLD_EMAIL);
	});

	itMongo("the link signs nobody in", async () => {
		const { client } = await signUp();
		await request(client);
		const other = new Client();
		expect(await other.open(await linkOf())).toBe(`${LANDING}done`);
		expect(other.cookies.size).toBe(0);
		expect(await other.email()).toBeNull();
	});

	itMongo("does not mix up two people sharing a browser", async () => {
		const { client } = await signUp();
		await request(client);
		const second = await signUp("eve@example.test");
		expect(await second.client.open(await linkOf())).toBe(`${LANDING}done`);
		expect(await second.client.email()).toBe("eve@example.test");
	});

	itMongo("sends no link when the notice could not be sent", async () => {
		noticeFails = true;
		const { client } = await signUp();
		expect((await request(client)).status).toBe(200);
		await mailOf("notice");
		noticeFails = false;
		await request(client, "other@example.test");
		expect((await mailOf("link")).to).toBe("other@example.test");
		expect(mails.filter((mail) => mail.kind === "link")).toHaveLength(1);
	});

	itMongo("reset links mailed to the old address stop working", async () => {
		const { client } = await signUp();
		const stranger = new Client();
		await stranger.post("/request-password-reset", {
			email: OLD_EMAIL,
			redirectTo: `${ORIGIN}${PASSWORD_RESET_PATH}`,
		});
		const reset = (await mailOf("reset")).url ?? "";
		await request(client);
		await client.open(await linkOf());
		expect(await stranger.open(reset)).toContain("error=INVALID_TOKEN");
	});

	itMongo("is refused where no mail can be sent", async () => {
		const { client } = await signUp();
		const refused = await client.post(
			EMAIL_CHANGE_PATH,
			{ newEmail: NEW_EMAIL, password: PASSWORD },
			authWithoutMail
		);
		expect(refused).toEqual({ code: "EMAIL_CHANGE_UNAVAILABLE", status: 400 });
	});

	itMongo("limits requests per address, wrong passwords too", async () => {
		const { client } = await signUp();
		for (let i = 0; i < EMAIL_CHANGE_LIMIT.max; i += 1) {
			expect((await request(client, NEW_EMAIL, "wrong")).status).toBe(400);
		}
		expect((await request(client)).status).toBe(429);
	});
});

describe("account password change", () => {
	itMongo("needs the current password and sends a notice", async () => {
		const { client, userId } = await signUp();
		const other = new Client();
		await other.post("/sign-in/email", {
			email: OLD_EMAIL,
			password: PASSWORD,
		});
		const change = (currentPassword: string, revokeOtherSessions: boolean) => ({
			currentPassword,
			newPassword: NEW_PASSWORD,
			revokeOtherSessions,
		});
		expect(
			(await client.post("/change-password", change("wrong-password", true)))
				.code
		).toBe("INVALID_PASSWORD");
		expect(mails).toHaveLength(0);

		expect(
			(await client.post("/change-password", change(PASSWORD, true))).status
		).toBe(200);
		expect((await mailOf("password")).to).toBe(OLD_EMAIL);
		expect((await signIn(OLD_EMAIL, NEW_PASSWORD)).status).toBe(200);
		expect((await signIn(OLD_EMAIL, PASSWORD)).status).toBe(401);
		// This browser stays signed in, the other one does not.
		const live = "/get-session?disableCookieCache=true";
		expect(await (await client.call("GET", live)).json()).not.toBeNull();
		expect(await (await other.call("GET", live)).json()).toBeNull();
		expect(
			await ActivityLog.countDocuments({
				type: "account.password_changed",
				userId,
			})
		).toBe(1);
	});

	itMongo("cancels a pending email change", async () => {
		const { client } = await signUp();
		await request(client);
		const link = await linkOf();
		await client.post("/change-password", {
			currentPassword: PASSWORD,
			newPassword: NEW_PASSWORD,
		});
		expect(await client.open(link)).toBe(`${LANDING}invalid`);
		expect(await client.email()).toBe(OLD_EMAIL);
	});

	itMongo("a reset cancels it too, and sends the notice", async () => {
		const { client } = await signUp();
		await request(client);
		const link = await linkOf();
		const stranger = new Client();
		await stranger.post("/request-password-reset", {
			email: OLD_EMAIL,
			redirectTo: `${ORIGIN}${PASSWORD_RESET_PATH}`,
		});
		const landing = await stranger.open((await mailOf("reset")).url ?? "");
		const token = new URL(landing ?? "").searchParams.get("token");
		const reset = await stranger.post("/reset-password", {
			newPassword: NEW_PASSWORD,
			token,
		});
		expect(reset.status).toBe(200);
		expect((await mailOf("password")).to).toBe(OLD_EMAIL);
		expect(await client.open(link)).toBe(`${LANDING}invalid`);
	});
});
