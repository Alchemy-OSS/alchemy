import { describe, expect, test } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import {
	StaffCodes,
	StaffPolicy,
	StaffProof,
} from "@alchemy/db/models/staff-sign-in.model";
import {
	confirmSession,
	proveSession,
	staffPolicy,
} from "@alchemy/db/staff-store";
import {
	resetStaffAction,
	STAFF_CONFIRM_MINUTES,
	STAFF_ERROR_CODES,
	STAFF_NOTICE_DAYS,
	StaffListDtoSchema,
} from "@alchemy/shared/staff-sign-in";
import mongoose from "mongoose";

import {
	parseResetArgs,
	resetAdminSignIn,
} from "../src/cli/reset-admin-sign-in";
import type { EmailMessage } from "../src/lib/email";
import { announceStaffSignIn } from "../src/services/staff-notice";
import { createStaffSignIn } from "../src/services/staff-sign-in";
import {
	createTestApp,
	createUser,
	TEST_SESSION_HEADER,
	type TestUser,
	testConfig,
} from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * The admin area's side of admin sign-in (#119): which requests pass, the
 * three days, the reset by another admin and the server command.
 */

const itMongo = registerMongoSuite({
	collections: ["user", "session", "passkey", "twoFactor", "apikey"],
	models: [ActivityLog, StaffCodes, StaffPolicy, StaffProof],
});

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const ADMINS: ReadonlySet<string> = new Set([
	"ada@example.test",
	"bo@example.test",
]);
const READ = ["GET", "/api/admin/staff"] as const;
/** A change that answers 404 once the guard lets it through. */
const CHANGE = [
	"POST",
	`/api/admin/fleet/rollouts/${"0".repeat(24)}/halt`,
] as const;

const users = () => mongoose.connection.collection("user");
const idOf = (user: TestUser) => new mongoose.Types.ObjectId(user.id);

function world() {
	const t = createTestApp({
		config: { adminEmails: ADMINS },
		staffSignIn: createStaffSignIn({ adminEmails: ADMINS }),
	});
	/** The error code of a request in that session, or its status. */
	const send = async (
		user: TestUser,
		sessionId: string,
		[method, path]: readonly [string, string],
		body?: unknown
	) => {
		const response = await t.request(user, method, path, body, {
			[TEST_SESSION_HEADER]: sessionId,
		});
		const json = (await response.json().catch(() => null)) as {
			error?: { code: string; details?: unknown };
		} | null;
		return {
			code: json?.error?.code ?? null,
			details: json?.error?.details,
			json,
			status: response.status,
		};
	};
	return { ...t, send };
}

/** An admin with an authenticator; `sessionId` proved nothing yet. */
async function admin(name: "ada" | "bo", methods = true) {
	const user = await createUser(name);
	if (methods) {
		await users().updateOne(
			{ _id: idOf(user) },
			{ $set: { twoFactorEnabled: true } }
		);
	}
	return { sessionId: `${name}-session`, user, userId: user.id };
}

const startedDaysAgo = (days: number) =>
	staffPolicy(ADMINS, new Date(Date.now() - days * DAY));

describe("the admin area", () => {
	itMongo("opens to a proven session only", async () => {
		const { send } = world();
		const ada = await admin("ada");
		const asked = await send(ada.user, ada.sessionId, READ);
		expect(asked).toMatchObject({
			code: STAFF_ERROR_CODES.confirmRequired,
			details: {
				action: null,
				methods: { authenticator: true, passkey: false },
			},
			status: 403,
		});
		await proveSession(ada);
		expect((await send(ada.user, ada.sessionId, READ)).status).toBe(200);
		// Not another session, and not somebody else's proof.
		expect((await send(ada.user, "other", READ)).status).toBe(403);
		const bo = await admin("bo");
		expect((await send(bo.user, ada.sessionId, READ)).status).toBe(403);
	});

	itMongo("asks for changes, then is quiet for 30 minutes", async () => {
		const { send } = world();
		const ada = await admin("ada");
		await proveSession(ada);
		const change = () => send(ada.user, ada.sessionId, CHANGE);
		expect((await change()).code).toBe(STAFF_ERROR_CODES.confirmRequired);
		const minutesAgo = (minutes: number) =>
			new Date(Date.now() - minutes * MINUTE);

		await confirmSession(ada, undefined, minutesAgo(STAFF_CONFIRM_MINUTES - 1));
		expect((await change()).code).not.toBe(STAFF_ERROR_CODES.confirmRequired);
		expect((await change()).status).not.toBe(403);
		const logged = await ActivityLog.findOne({
			type: "account.critical_action",
			userId: ada.userId,
		}).lean();
		expect(logged?.metadata?.action).toBe(CHANGE.join(" "));

		await confirmSession(ada, undefined, minutesAgo(STAFF_CONFIRM_MINUTES + 1));
		expect((await change()).code).toBe(STAFF_ERROR_CODES.confirmRequired);
		// Reading goes on.
		expect((await send(ada.user, ada.sessionId, READ)).status).toBe(200);
	});

	itMongo("a dry run of a redeploy only reads", async () => {
		const { send } = world();
		const ada = await admin("ada");
		await proveSession(ada);
		const redeploy = (dryRun: boolean) =>
			send(ada.user, ada.sessionId, ["POST", "/api/admin/fleet/redeploy"], {
				dryRun,
			});
		expect((await redeploy(true)).code).not.toBe(
			STAFF_ERROR_CODES.confirmRequired
		);
		expect((await redeploy(false)).code).toBe(
			STAFF_ERROR_CODES.confirmRequired
		);
	});

	itMongo("without a method: open for three days, then closed", async () => {
		const { send } = world();
		const ada = await admin("ada", false);
		await startedDaysAgo(STAFF_NOTICE_DAYS - 1);
		expect((await send(ada.user, ada.sessionId, READ)).status).toBe(200);
		expect((await send(ada.user, ada.sessionId, CHANGE)).status).not.toBe(403);

		await StaffPolicy.deleteMany({});
		await startedDaysAgo(STAFF_NOTICE_DAYS + 1);
		for (const route of [READ, CHANGE]) {
			expect(await send(ada.user, ada.sessionId, route)).toMatchObject({
				code: STAFF_ERROR_CODES.methodRequired,
				status: 403,
			});
		}
	});

	itMongo("a later admin gets no three days", async () => {
		const { send } = world();
		await staffPolicy(new Set(["ada@example.test"]));
		const bo = await admin("bo", false);
		expect((await send(bo.user, bo.sessionId, READ)).code).toBe(
			STAFF_ERROR_CODES.methodRequired
		);
	});

	itMongo("API keys keep their own routes", async () => {
		const guard = createStaffSignIn({ adminEmails: ADMINS });
		const { user } = await admin("ada");
		const caller = {
			principal: { keyId: "key", scope: null, userId: user.id },
			user,
		};
		await guard.assertAdmin(caller);
		await guard.assertCritical(caller, "POST /api/admin/servers");
		await expect(guard.assertAction(caller, "any")).rejects.toThrow();
	});

	itMongo("a key that makes servers needs the confirmation", async () => {
		const { send } = world();
		const ada = await admin("ada");
		await proveSession(ada);
		const answer = await send(
			ada.user,
			ada.sessionId,
			["POST", "/api/account/api-keys"],
			{
				name: "bots",
				scope: {
					createServers: { max: 1 },
					ownerKey: true,
					permissions: ["power"],
					serverIds: "created",
				},
			}
		);
		expect(answer.code).toBe(STAFF_ERROR_CODES.confirmRequired);
	});

	itMongo("so does a key that adopts servers", async () => {
		const { send } = world();
		const ada = await admin("ada");
		await proveSession(ada);
		const body = {
			name: "platform",
			scope: {
				adoptServers: true,
				permissions: ["console.read"],
				serverIds: "created",
			},
		};
		const make = () =>
			send(ada.user, ada.sessionId, ["POST", "/api/account/api-keys"], body);
		expect((await make()).code).toBe(STAFF_ERROR_CODES.confirmRequired);
		await confirmSession(ada, undefined);
		expect((await make()).status).toBe(201);
	});
});

describe("a lost device", () => {
	const reset = (userId: string) =>
		["POST", `/api/admin/staff/${userId}/reset-two-step`] as const;
	const reason = { reason: "Lost phone" };

	itMongo("another admin resets it, asked every time", async () => {
		const { send } = world();
		const ada = await admin("ada");
		const bo = await admin("bo");
		await proveSession(bo);
		await mongoose.connection.collection("session").insertOne({
			token: "bo-token",
			userId: idOf(bo.user),
		});
		await mongoose.connection.collection("passkey").insertOne({
			credentialID: "bo-key",
			userId: idOf(bo.user),
		});
		const apiKeys = mongoose.connection.collection("apikey");
		await apiKeys.insertMany([
			{ enabled: true, name: "bo", referenceId: bo.userId },
			{ enabled: true, name: "ada", referenceId: ada.userId },
		]);
		const go = (body: unknown = reason) =>
			send(ada.user, ada.sessionId, reset(bo.userId), body);

		// The quiet 30 minutes do not cover it, nor does another admin's reset.
		await confirmSession(ada, undefined);
		expect(await go()).toMatchObject({
			code: STAFF_ERROR_CODES.confirmRequired,
			details: { action: resetStaffAction(bo.userId) },
		});
		await confirmSession(ada, resetStaffAction(ada.userId));
		expect((await go()).code).toBe(STAFF_ERROR_CODES.confirmRequired);

		await confirmSession(ada, resetStaffAction(bo.userId));
		// A reason is needed, and a refused request keeps the confirmation.
		expect((await go({ reason: " " })).status).toBe(400);
		expect((await go()).status).toBe(200);
		expect((await go()).code).toBe(STAFF_ERROR_CODES.confirmRequired);

		for (const name of ["session", "passkey"]) {
			const left = await mongoose.connection
				.collection(name)
				.countDocuments({ userId: idOf(bo.user) });
			expect(left).toBe(0);
		}
		const on = await apiKeys.find({ enabled: true }).toArray();
		expect(on.map((key) => key.name)).toEqual(["ada"]);
		expect(await StaffProof.countDocuments({ userId: bo.userId })).toBe(0);
		const list = StaffListDtoSchema.parse(
			(await send(ada.user, ada.sessionId, READ)).json
		);
		expect(list.members).toMatchObject([
			{
				email: "ada@example.test",
				methods: { authenticator: true },
				you: true,
			},
			{
				email: "bo@example.test",
				methods: { authenticator: false, passkey: false },
				you: false,
			},
		]);
		const rows = await ActivityLog.find({
			type: { $in: ["account.two_step_reset", "account.staff_two_step_reset"] },
		}).lean();
		expect(rows.map((row) => String(row.userId)).sort()).toEqual(
			[ada.userId, bo.userId].sort()
		);
		expect(rows.every((row) => row.metadata?.reason === "Lost phone")).toBe(
			true
		);
	});

	itMongo("not the own one, and only admins", async () => {
		const { send } = world();
		const ada = await admin("ada");
		await confirmSession(ada, resetStaffAction(ada.userId));
		const own = await send(ada.user, ada.sessionId, reset(ada.userId), reason);
		expect(own.status).toBe(409);
		const player = await createUser("player");
		const other = await send(ada.user, ada.sessionId, reset(player.id), reason);
		expect(other.status).toBe(404);
	});

	test("the server command needs an address and a reason", () => {
		expect(parseResetArgs(["ada@example.test"])).toBeNull();
		expect(parseResetArgs(["--reason", "mail me at a@b.c"])).toBeNull();
		expect(
			parseResetArgs(["ada@example.test", "--reason", "Lost phone"])
		).toEqual({ email: "ada@example.test", reason: "Lost phone" });
	});

	itMongo("the server command lets the only admin back in", async () => {
		const { send } = world();
		const ada = await admin("ada");
		const sent: EmailMessage[] = [];
		const deps = {
			config: testConfig({ adminEmails: ADMINS }),
			email: {
				send: (message: EmailMessage) => {
					sent.push(message);
					return Promise.resolve(true);
				},
			},
		};
		await expect(
			resetAdminSignIn(deps, { email: "eve@example.test", reason: "Mine" })
		).rejects.toThrow("ADMIN_EMAILS");
		await resetAdminSignIn(deps, {
			email: "Ada@Example.test",
			reason: "Lost phone",
		});
		expect(sent).toMatchObject([
			{ template: "two-step-changed", to: "ada@example.test" },
		]);
		// Password only again: the setup is what stands before the area.
		await startedDaysAgo(STAFF_NOTICE_DAYS + 1);
		expect((await send(ada.user, "new-session", READ)).code).toBe(
			STAFF_ERROR_CODES.methodRequired
		);
	});
});

describe("the notice", () => {
	itMongo("starts the three days and goes out once", async () => {
		const mails: string[] = [];
		const deps = {
			capacity: {
				emailOperators: (subject: string, text: string) => {
					mails.push(`${subject}\n${text}`);
					return Promise.resolve();
				},
			},
			config: testConfig({ adminEmails: ADMINS }),
		};
		expect(await announceStaffSignIn(deps)).toBe(true);
		expect(await announceStaffSignIn(deps)).toBe(false);
		expect(mails).toHaveLength(1);
		expect(mails[0]).toContain("/account/security");
		expect((await StaffPolicy.findOne().lean())?.noticeEmails.sort()).toEqual([
			...ADMINS,
		]);
		const nobody = {
			...deps,
			config: testConfig({ adminEmails: new Set<string>() }),
		};
		expect(await announceStaffSignIn(nobody)).toBe(false);
	});
});
