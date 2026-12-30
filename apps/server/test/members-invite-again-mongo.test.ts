import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ServerInvite } from "@alchemy/db/models/server-invite.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import type { CreateInviteResponse } from "@alchemy/shared/permissions";

import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

/** #286: what an invite answers when it is created, and when it is used again. */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, ServerInvite, ServerMember],
});

/** A server whose member joined with an invite a while ago. */
async function joined() {
	const t = createTestApp();
	const owner = await createUser("owner");
	const member = await createUser("member");
	const server = await createGameServer(owner.id);
	const serverId = server._id.toString();
	const created = await t.request(
		owner,
		"POST",
		`/api/servers/${serverId}/members/invites`,
		{ email: member.email, permissions: ["power"] }
	);
	expect(created.status).toBe(201);
	const invite = (await created.json()) as CreateInviteResponse;
	const token = invite.inviteUrl.split("/").pop();
	const accept = () =>
		t.request(member, "POST", `/api/invites/${token}/accept`);
	expect((await accept()).status).toBe(200);
	await ServerInvite.updateOne(
		{ _id: invite.invite.id },
		{ $set: { acceptedAt: new Date(Date.now() - 60_000) } }
	);
	return { accept, invite, member, owner, serverId, t };
}

describe("an invite", () => {
	itMongo("says when its link was not emailed", async () => {
		// The test platform sends no email.
		const { invite } = await joined();
		expect(invite.emailed).toBe(false);
	});

	itMongo("answers a member who opens it again with the server", async () => {
		const { accept, serverId } = await joined();
		const again = await accept();
		expect(again.status).toBe(200);
		expect(await again.json()).toEqual({ serverId });
	});

	itMongo("is used up for somebody who was removed", async () => {
		const { accept, member, owner, serverId, t } = await joined();
		const membership = await ServerMember.findOne({ userId: member.id });
		const removed = await t.request(
			owner,
			"DELETE",
			`/api/servers/${serverId}/members/${membership?._id}`
		);
		expect(removed.status).toBe(200);
		const again = await accept();
		expect(again.status).toBe(410);
		expect(await again.json()).toMatchObject({
			error: {
				code: "invite_invalid",
				message: "This invite was already used. Ask for a new one",
			},
		});
		expect(await ServerMember.countDocuments({ userId: member.id })).toBe(0);
	});

	itMongo("still works for a member who became the owner", async () => {
		const { accept, member, serverId } = await joined();
		await ServerMember.deleteMany({ userId: member.id });
		await GameServer.updateOne(
			{ _id: serverId },
			{ $set: { userId: member.id } }
		);
		expect((await accept()).status).toBe(200);
	});
});
