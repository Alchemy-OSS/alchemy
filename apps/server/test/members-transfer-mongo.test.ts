import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import type { OwnershipTransferResponse } from "@alchemy/shared/ownership-transfer";
import { newTransfer } from "../src/services/ownership-transfer";
import {
	createGameServer,
	createTestApp,
	createUser,
	type TestUser,
} from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * The ownership transfer routes the panel uses: the owner offers the
 * server to a member and can cancel, the member sees the offer and accepts
 * or declines (DELETE), and billing that blocks it is explained to both.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, ServerMember],
});

async function world(fields: Record<string, unknown> = {}) {
	const t = createTestApp();
	const owner = await createUser("owner");
	const member = await createUser("member");
	const other = await createUser("other");
	const server = await createGameServer(owner.id, fields);
	const membership = await ServerMember.create({
		invitedBy: owner.id,
		permissions: ["console.read"],
		serverId: server._id,
		userId: member.id,
	});
	await ServerMember.create({
		invitedBy: owner.id,
		permissions: ["console.read"],
		serverId: server._id,
		userId: other.id,
	});
	const path = `/api/servers/${server._id}/members/transfer`;
	const read = async (user: TestUser) => {
		const res = await t.request(user, "GET", path);
		expect(res.status).toBe(200);
		return (await res.json()) as OwnershipTransferResponse;
	};
	const offer = () =>
		t.request(owner, "POST", path, {
			confirmName: "Test server",
			memberId: membership._id.toString(),
		});
	return { member, offer, other, owner, path, read, server, t };
}

async function errorCode(res: Response): Promise<string> {
	return ((await res.json()) as { error: { code: string } }).error.code;
}

describe("ownership transfer routes", () => {
	itMongo("the member sees the offer and can decline it", async () => {
		const { member, offer, other, owner, path, read, server, t } =
			await world();
		expect(await read(owner)).toEqual({ blocked: null, transfer: null });

		const offered = await offer();
		expect(offered.status).toBe(201);
		const body = (await offered.json()) as OwnershipTransferResponse;
		expect(body.transfer?.toUserId).toBe(member.id);

		const seen = await read(member);
		expect(seen.blocked).toBeNull();
		expect(seen.transfer?.fromUserId).toBe(owner.id);
		expect(seen.transfer?.toEmail).toBe(member.email);
		// Another member learns nothing, not even the billing state.
		expect(await read(other)).toEqual({ transfer: null });
		const stranger = await t.request(other, "DELETE", path);
		expect(stranger.status).toBe(409);

		const declined = await t.request(member, "DELETE", path);
		expect(declined.status).toBe(200);
		const doc = await GameServer.findById(server._id).lean();
		expect(doc?.ownershipTransfer ?? null).toBeNull();
		expect(doc?.userId).toBe(owner.id);
		expect(
			await ActivityLog.countDocuments({ type: "ownership.transfer_declined" })
		).toBe(1);
		expect((await read(member)).transfer).toBeNull();
	});

	itMongo("the owner cancels; a new offer can be accepted", async () => {
		const { member, offer, owner, path, read, server, t } = await world();
		expect((await offer()).status).toBe(201);
		const canceled = await t.request(owner, "DELETE", path);
		expect(canceled.status).toBe(200);
		expect(
			await ActivityLog.countDocuments({ type: "ownership.transfer_canceled" })
		).toBe(1);
		expect((await read(member)).transfer).toBeNull();
		const late = await t.request(member, "POST", `${path}/accept`);
		expect(late.status).toBe(409);
		expect(await errorCode(late)).toBe("transfer_unavailable");

		expect((await offer()).status).toBe(201);
		const accepted = await t.request(member, "POST", `${path}/accept`);
		expect(accepted.status).toBe(200);
		expect(await accepted.json()).toEqual({ serverId: server._id.toString() });
		const doc = await GameServer.findById(server._id).lean();
		expect(doc?.userId).toBe(member.id);
		expect(doc?.ownershipTransfer ?? null).toBeNull();
		// The old owner stays on as a member; the new owner has no row.
		expect(
			await ServerMember.exists({ serverId: server._id, userId: owner.id })
		).not.toBeNull();
		expect(
			await ServerMember.exists({ serverId: server._id, userId: member.id })
		).toBeNull();
	});

	itMongo("billing that blocks it is explained to both sides", async () => {
		const { member, offer, owner, path, read, server, t } = await world({
			billing: { polarCustomerId: "cus_fixture" },
		});
		const before = await read(owner);
		expect(before.transfer).toBeNull();
		expect(before.blocked).toContain("payment account");
		const refused = await offer();
		expect(refused.status).toBe(409);
		expect(await errorCode(refused)).toBe("transfer_blocked");

		// An offer made before a payer was bound: the member sees why it
		// cannot be accepted, and accepting is refused the same way.
		await GameServer.updateOne(
			{ _id: server._id },
			{ $set: { ownershipTransfer: newTransfer(member.id) } }
		);
		const seen = await read(member);
		expect(seen.transfer?.toUserId).toBe(member.id);
		expect(seen.blocked).toBe(before.blocked ?? "");
		const accept = await t.request(member, "POST", `${path}/accept`);
		expect(accept.status).toBe(409);
		expect(await errorCode(accept)).toBe("transfer_blocked");
		expect((await GameServer.findById(server._id).lean())?.userId).toBe(
			owner.id
		);
	});
});
