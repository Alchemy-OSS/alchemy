import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import { SftpCredential } from "@alchemy/db/models/sftp-credential.model";
import type { SftpCredentialCreatedDto } from "@alchemy/shared/sftp";

import { clearExpiredActivityOrigins } from "../src/services/account-audit";
import { purgeAccount } from "../src/services/account-purge";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { FakeAgent } from "./helpers/fake-agent";
import { registerMongoSuite } from "./helpers/mongo-suite";

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, ServerMember, SftpCredential],
});

const ADDRESS = "203.0.113.45";
const DAY_MS = 24 * 60 * 60_000;

interface ActivityFeed {
	activity: {
		ip?: string | null;
		message: string;
		metadata: Record<string, unknown>;
		type: string;
	}[];
}

/** An owner, a member who uses SFTP and a member with console access only. */
async function world() {
	const t = createTestApp();
	const owner = await createUser("owner");
	const sftpUser = await createUser("sftpuser");
	const bystander = await createUser("bystander");
	const server = await createGameServer(owner.id, {
		sftpEnabled: true,
		slug: "mc-ipcheck",
	});
	await ServerMember.create([
		{
			invitedBy: owner.id,
			permissions: ["files.read", "files.write"],
			serverId: server._id,
			userId: sftpUser.id,
		},
		{
			invitedBy: owner.id,
			permissions: ["console.read"],
			serverId: server._id,
			userId: bystander.id,
		},
	]);
	const feed = async (user: typeof owner) => {
		const res = await t.request(
			user,
			"GET",
			`/api/servers/${server._id}/activity`
		);
		expect(res.status).toBe(200);
		const body = (await res.json()) as ActivityFeed;
		return body.activity.filter((entry) => entry.type === "sftp.login");
	};
	return { bystander, feed, owner, server, sftpUser, t };
}

describe("SFTP login activity keeps the address private (#71)", () => {
	itMongo(
		"a new login stores the address in the owner/actor-only field",
		async () => {
			const { bystander, feed, owner, server, sftpUser, t } = await world();
			const agent = new FakeAgent(t.deps.hub, server._id.toString(), {
				features: ["sftp", "agent-requests"],
				handlers: { "sftp.revoke": () => ({ closed: 0 }) },
			});
			await agent.connect();
			const created = (await (
				await t.request(sftpUser, "POST", "/api/account/sftp")
			).json()) as SftpCredentialCreatedDto;
			await agent.send({
				id: "auth",
				method: "sftp.auth",
				params: {
					password: created.password,
					remoteIp: ADDRESS,
					username: `${created.credential.sftpId}.mc-ipcheck`,
				},
				type: "request",
			});
			const answer = agent.frames
				.filter((f) => f.type === "response" && f.id === "auth")
				.at(-1) as { result?: { ok: boolean } } | undefined;
			expect(answer?.result?.ok).toBe(true);

			const stored = await ActivityLog.findOne({ type: "sftp.login" }).lean();
			expect(stored?.ip).toBe(ADDRESS);
			expect(stored?.message).toBe("SFTP login (read/write)");
			expect(JSON.stringify(stored?.metadata)).not.toContain(ADDRESS);

			const [seenByBystander] = await feed(bystander);
			expect(JSON.stringify(seenByBystander)).not.toContain(ADDRESS);
			expect(seenByBystander?.message).toBe("SFTP login (read/write)");
			expect((await feed(owner))[0]?.ip).toBe(ADDRESS);
			expect((await feed(sftpUser))[0]?.ip).toBe(ADDRESS);
		}
	);

	itMongo(
		"older entries hide the address from other members and lose it with age",
		async () => {
			const { bystander, feed, owner, server, sftpUser } = await world();
			const createdAt = new Date(Date.now() - DAY_MS);
			await ActivityLog.create({
				createdAt,
				message: `SFTP login (read-only) from ${ADDRESS}`,
				metadata: { remoteIp: ADDRESS, write: false },
				serverId: server._id,
				type: "sftp.login",
				userId: sftpUser.id,
			});

			const [seenByBystander] = await feed(bystander);
			expect(JSON.stringify(seenByBystander)).not.toContain(ADDRESS);
			expect(seenByBystander?.message).toBe("SFTP login (read-only)");
			expect(seenByBystander?.metadata).toEqual({ write: false });
			// The owner and the member who logged in still see it until the sweep.
			expect((await feed(owner))[0]?.message).toContain(ADDRESS);
			expect((await feed(sftpUser))[0]?.message).toContain(ADDRESS);

			// Not yet old enough: kept.
			await clearExpiredActivityOrigins(new Date());
			expect(
				(await ActivityLog.findOne({ type: "sftp.login" }).lean())?.message
			).toContain(ADDRESS);
			// Past the retention period: gone for everyone.
			await clearExpiredActivityOrigins(new Date(Date.now() + 400 * DAY_MS));
			const swept = await ActivityLog.findOne({ type: "sftp.login" }).lean();
			expect(JSON.stringify(swept)).not.toContain(ADDRESS);
			expect(swept?.message).toBe("SFTP login (read-only)");
			expect(swept?.metadata).toEqual({ write: false });
		}
	);

	itMongo("account deletion clears the address of new entries", async () => {
		const { server, sftpUser } = await world();
		await ActivityLog.create({
			actorType: "sftp",
			ip: ADDRESS,
			message: "SFTP login (read/write)",
			metadata: { write: true },
			serverId: server._id,
			type: "sftp.login",
			userId: sftpUser.id,
		});
		await purgeAccount(null, sftpUser.id, sftpUser.email);
		const left = await ActivityLog.findOne({ type: "sftp.login" }).lean();
		expect(left).not.toBeNull();
		expect(JSON.stringify(left)).not.toContain(ADDRESS);
	});
});
