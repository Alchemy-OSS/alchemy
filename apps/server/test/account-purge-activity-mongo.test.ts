import { describe, expect, test } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ServerInvite } from "@alchemy/db/models/server-invite.model";
import mongoose from "mongoose";

import { purgeAccount } from "../src/services/account-purge";
import {
	identifierNamesEmail,
	redactAddresses,
} from "../src/services/account-purge-activity";
import { createGameServer, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

const itMongo = registerMongoSuite({
	collections: ["user", "verification"],
	models: [ActivityLog, GameServer, ServerInvite],
});

const ANN = "ann@example.com";
const DAY = 24 * 60 * 60_000;

describe("finding one address in text (#225)", () => {
	test("replaces the address, also at the end of a sentence", () => {
		for (const [text, redacted] of [
			[ANN, "Deleted user"],
			[`Invited ${ANN}`, "Invited Deleted user"],
			["Invited Ann@Example.com.", "Invited Deleted user."],
			[`${ANN}'s role changed`, "Deleted user's role changed"],
			[`Removed (${ANN}), ${ANN}`, "Removed (Deleted user), Deleted user"],
			[`<${ANN}> left`, "<Deleted user> left"],
		] as const) {
			expect(redactAddresses(text, [ANN])).toBe(redacted);
		}
	});

	test("leaves a longer address that contains it", () => {
		for (const other of [
			"joann@example.com",
			"jo.ann@example.com",
			"jo-ann@example.com",
			"jo+ann@example.com",
			"o'ann@example.com",
			"ann@example.com.sg",
			"ann@example.com-x",
			"ann@example.com-x.org",
			"ann@example.community",
			"ann@exampleXcom",
		]) {
			expect(redactAddresses(`Invited ${other}`, [ANN])).toBe(
				`Invited ${other}`
			);
		}
		expect(redactAddresses("Invited éann@example.com", [ANN])).toBe(
			"Invited éann@example.com"
		);
	});

	test("an address with characters that mean something in a pattern", () => {
		const email = "a.b+c|d@example.com";
		expect(redactAddresses(`Invited ${email}`, [email])).toBe(
			"Invited Deleted user"
		);
		expect(redactAddresses("Invited aXb+c|d@example.com", [email])).toBe(
			"Invited aXb+c|d@example.com"
		);
	});

	test("verification identifiers of exactly this person", () => {
		for (const identifier of [
			ANN,
			"Ann@example.com",
			`email-verification:${ANN}`,
			`${ANN}:reset`,
			`sign-in-otp-${ANN}`,
			`email-verification-otp-${ANN}`,
			`forget-password-otp-${ANN}`,
		]) {
			expect([identifier, identifierNamesEmail(identifier, ANN)]).toEqual([
				identifier,
				true,
			]);
		}
		for (const identifier of [
			"joann@example.com",
			"email-verification:joann@example.com",
			"sign-in-otp-joann@example.com",
			"sign-in-otp-jo-ann@example.com",
			"sign-in-otp-ann@example.com.sg",
			"reset-password:token",
		]) {
			expect([identifier, identifierNamesEmail(identifier, ANN)]).toEqual([
				identifier,
				false,
			]);
		}
	});
});

function verificationIds() {
	return mongoose.connection
		.collection("verification")
		.find({})
		.toArray()
		.then((rows) => rows.map((row) => row.identifier).sort());
}

describe("what the purge leaves of a person in the activity (#219, #225)", () => {
	itMongo("no IP address or browser on any entry of the person", async () => {
		const owner = await createUser("owner");
		const ann = await createUser("ann", { email: ANN });
		const server = await createGameServer(owner.id);
		const origin = { ip: "203.0.113.9", userAgent: "Browser/1.0" };
		await ActivityLog.create([
			{
				...origin,
				message: "Server restarted",
				serverId: server._id,
				type: "power.restart",
				userId: ann.id,
			},
			{
				...origin,
				message: "SFTP login (read-only) from 203.0.113.9",
				metadata: { remoteIp: origin.ip },
				serverId: server._id,
				type: "sftp.login",
				userId: ann.id,
			},
			{
				...origin,
				message: "Server stopped",
				serverId: server._id,
				type: "power.stop",
				userId: owner.id,
			},
		]);

		await purgeAccount(null, ann.id, ann.email);

		const left = await ActivityLog.find({ userId: null }).lean();
		expect(left.map((entry) => entry.message).sort()).toEqual([
			"SFTP login",
			"Server restarted",
		]);
		for (const entry of left) {
			expect(entry.metadata).toEqual({ actorName: "Deleted user" });
			expect(entry.ip).toBeUndefined();
			expect(entry.userAgent).toBeUndefined();
		}
		// Somebody else's entry keeps both.
		const others = await ActivityLog.findOne({ userId: owner.id }).lean();
		expect(others).toMatchObject(origin);
	});

	itMongo("no earlier address of the person", async () => {
		const owner = await createUser("owner");
		const ann = await createUser("ann", { email: ANN });
		// Has the address that was Ann's first.
		const heir = await createUser("heir", { email: "first@example.com" });
		const server = await createGameServer(owner.id);
		const invite = (email: string) =>
			ServerInvite.create({
				acceptedAt: new Date(),
				acceptedBy: ann.id,
				email,
				expiresAt: new Date(Date.now() + DAY),
				invitedBy: owner.id,
				serverId: server._id,
				status: "accepted",
				tokenHash: email,
			});
		const first = await invite("first@example.com");
		const second = await invite("second@example.com");
		const entry = (
			message: string,
			type: string,
			userId: string,
			metadata: Record<string, unknown> = {}
		) => ({ message, metadata, serverId: server._id, type, userId });
		await ActivityLog.create([
			entry("Invited first@example.com", "members.invited", owner.id, {
				inviteId: first._id.toString(),
			}),
			entry(
				"first@example.com accepted the invite",
				"members.accepted",
				ann.id,
				{ inviteId: first._id.toString() }
			),
			entry("Invited second@example.com", "members.invited", owner.id, {
				inviteId: second._id.toString(),
			}),
			// The invite of this one has expired and is gone.
			entry("Removed third@example.com", "members.removed", owner.id, {
				memberUserId: ann.id,
			}),
			entry("fourth@example.com left the server", "members.left", ann.id, {
				memberUserId: ann.id,
			}),
			// An invite that was withdrawn: only the text says whose it was.
			entry("Invited fourth@example.com", "members.invited", owner.id, {
				inviteId: "gone",
			}),
			// The heir's own, although the address was Ann's once.
			entry("Removed first@example.com", "members.removed", owner.id, {
				memberUserId: heir.id,
			}),
			entry("Invited joann@example.com", "members.invited", owner.id),
		]);

		await purgeAccount(null, ann.id, ann.email);

		const left = await ActivityLog.find({}).lean();
		expect(left.map((row) => row.message).sort()).toEqual([
			"Deleted user accepted the invite",
			"Deleted user left the server",
			"Invited Deleted user",
			"Invited Deleted user",
			"Invited Deleted user",
			"Invited joann@example.com",
			"Removed Deleted user",
			"Removed first@example.com",
		]);
		expect(JSON.stringify(left)).not.toContain(ann.id);
		expect(await ServerInvite.countDocuments({ acceptedBy: ann.id })).toBe(0);
	});

	itMongo("verification rows of the person only", async () => {
		const ann = await createUser("ann", { email: ANN });
		await mongoose.connection.collection("verification").insertMany([
			{ identifier: ANN, value: "1" },
			{ identifier: `sign-in-otp-${ANN}`, value: "2" },
			{ identifier: "reset-password:token", value: ann.id },
			{ identifier: "joann@example.com", value: "3" },
			{ identifier: "sign-in-otp-joann@example.com", value: "4" },
			{ identifier: "ann@example.com.sg", value: "5" },
		]);

		await purgeAccount(null, ann.id, ann.email);

		expect(await verificationIds()).toEqual([
			"ann@example.com.sg",
			"joann@example.com",
			"sign-in-otp-joann@example.com",
		]);
	});
});
