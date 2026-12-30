import { afterEach, describe, expect } from "bun:test";
import { toObjectId } from "@alchemy/db/ids";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import type { ApiKeyScope } from "@alchemy/shared/api-keys";
import {
	accessFor,
	type GrantablePermission,
	OWNER_ACCESS,
	type ServerAccess,
} from "@alchemy/shared/permissions";
import mongoose from "mongoose";

import { ServerBus } from "../src/realtime/bus";
import {
	type GuardedSocket,
	type KeyGuard,
	refreshAccess,
	type SocketCaller,
	socketGuard,
} from "../src/routes/socket-guards";
import type { AppDeps } from "../src/types";
import { createGameServer, createUser, type TestUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { waitFor } from "./helpers/wait";

/**
 * The re-check of an open panel socket reads the membership again: a change
 * handled by another API instance never reaches this one's bus.
 */

const itMongo = registerMongoSuite({
	collections: ["user", "session"],
	models: [GameServer, ServerMember],
});

const SCOPE: ApiKeyScope = {
	ownerKey: false,
	permissions: ["console.read", "power"],
	serverIds: "*",
};

const guards: KeyGuard[] = [];

afterEach(() => {
	for (const guard of guards.splice(0)) {
		guard.stop();
	}
});

async function addSession(user: TestUser): Promise<string> {
	const _id = new mongoose.Types.ObjectId();
	await mongoose.connection.collection("session").insertOne({
		_id,
		expiresAt: new Date(Date.now() + 60 * 60_000),
		userId: toObjectId(user.id),
	});
	return _id.toString();
}

/** A server with one member, and a way to open their guarded socket. */
async function world(permissions: GrantablePermission[]) {
	const owner = await createUser("owner");
	const member = await createUser("member");
	const server = await createGameServer(owner.id);
	const serverId = server._id.toString();
	await ServerMember.create({
		invitedBy: owner.id,
		permissions,
		serverId: server._id,
		userId: member.id,
	});
	const bus = new ServerBus();
	let keyChecks = 0;
	const apiKeys = {
		currentScope: () => {
			keyChecks += 1;
			return Promise.resolve(SCOPE);
		},
	} as unknown as AppDeps["apiKeys"];

	const open = async (
		user: TestUser,
		start: ServerAccess,
		keyId: string | null = null
	) => {
		const socket = {
			access: start,
			revoked: false,
			sent: [] as ServerAccess[],
		};
		const caller: SocketCaller = {
			keyId,
			scope: keyId ? SCOPE : null,
			sessionId: keyId ? null : await addSession(user),
			user: user as never,
		};
		const handle: GuardedSocket = {
			access: () => socket.access,
			isRevoked: () => socket.revoked,
			revoke: () => {
				socket.revoked = true;
			},
			setAccess: (next) => {
				socket.access = next;
				socket.sent.push(next);
			},
		};
		const guard = socketGuard({ apiKeys, bus }, serverId, caller, handle);
		if (!guard) {
			throw new Error("no guard for this socket");
		}
		guards.push(guard);
		guard.start();
		return { caller, handle, socket };
	};
	return { bus, keyChecks: () => keyChecks, member, open, owner, serverId };
}

describe("the re-check of a panel socket", () => {
	itMongo("cuts off a member whose removal it was not told", async () => {
		const { bus, member, open } = await world(["console.read"]);
		const { socket } = await open(
			member,
			accessFor("member", ["console.read"])
		);
		await ServerMember.deleteMany({ userId: member.id });
		bus.publishSessionsRevoked(member.id);
		await waitFor(() => socket.revoked, { message: "the socket to close" });
	});

	itMongo("applies permissions that were taken away", async () => {
		const { bus, member, open } = await world(["power"]);
		const { socket } = await open(
			member,
			accessFor("member", ["console.read", "power"])
		);
		bus.publishSessionsRevoked(member.id);
		await waitFor(() => socket.sent.length > 0, { message: "new access" });
		expect(socket.sent).toEqual([accessFor("member", ["power"])]);
		expect(socket.revoked).toBe(false);
	});

	itMongo("does the same for a socket opened with an API key", async () => {
		const { bus, keyChecks, member, open } = await world([
			"console.read",
			"power",
		]);
		const { socket } = await open(
			member,
			accessFor("member", ["console.read", "power"]),
			"key-1"
		);
		await ServerMember.deleteMany({ userId: member.id });
		bus.publishKeyChange("key-1");
		await waitFor(() => socket.revoked, { message: "the socket to close" });
		expect(keyChecks()).toBe(1);
	});

	itMongo("leaves an unchanged access and a deleted server alone", async () => {
		const { open, owner, serverId } = await world(["power"]);
		const { caller, handle, socket } = await open(owner, OWNER_ACCESS);
		await refreshAccess(serverId, caller, handle);
		await GameServer.updateOne(
			{ _id: toObjectId(serverId) },
			{ $set: { status: "deleted" } }
		);
		await refreshAccess(serverId, caller, handle);
		expect(socket.sent).toEqual([]);
		expect(socket.revoked).toBe(false);
	});
});
