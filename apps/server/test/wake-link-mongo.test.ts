import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import { WakeLink } from "@alchemy/db/models/wake-link.model";
import type { WakeLinkDto, WakeLinkStatusDto } from "@alchemy/shared/wake-link";

import { removeCollaboration } from "../src/services/server-delete";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, ProvisionJob, ServerMember, WakeLink],
});

const LINK = /^https:\/\/app\.test\/w\/([A-Za-z0-9_-]{22})$/;
const ORIGIN = { origin: "https://app.test" };
/** A sleeping game that no join attempt can wake. */
const ASLEEP = {
	autoWake: { enabled: false },
	gameId: "tf2",
	ipv4: "5.6.7.8",
	status: "hibernated",
};

type TestApp = ReturnType<typeof createTestApp>;
type Owner = Awaited<ReturnType<typeof createUser>>;

const json = async <T>(response: Response | Promise<Response>): Promise<T> =>
	(await (await response).json()) as T;

const wakeJobs = () => ProvisionJob.countDocuments({ action: "wake" }).exec();

async function newLink(t: TestApp, owner: Owner, id: string): Promise<string> {
	const { url } = await json<WakeLinkDto>(
		t.request(owner, "POST", `/api/servers/${id}/wake-link`)
	);
	const token = LINK.exec(url ?? "")?.[1];
	if (!token) {
		throw new Error(`not a wake link: ${url}`);
	}
	return token;
}

const look = (t: TestApp, token: string) =>
	t.request(null, "GET", `/api/public/wake/${token}`);

const wake = (t: TestApp, token: string) =>
	t.request(null, "POST", `/api/public/wake/${token}`, {}, ORIGIN);

async function setup(
	fields: Record<string, unknown> = {},
	options: Parameters<typeof createTestApp>[0] = {}
) {
	const t = createTestApp(options);
	const owner = await createUser("owner");
	t.login(owner);
	const server = await createGameServer(owner.id, { ...ASLEEP, ...fields });
	return { id: server._id.toString(), owner, server, t };
}

describe("wake link (#49)", () => {
	itMongo("off by default, then one link shows and wakes", async () => {
		const { id, owner, t } = await setup();
		expect(
			await json<WakeLinkDto>(
				t.request(owner, "GET", `/api/servers/${id}/wake-link`)
			)
		).toEqual({ createdAt: null, url: null });

		const token = await newLink(t, owner, id);
		const page = await look(t, token);
		expect(page.status).toBe(200);
		expect(page.headers.get("cache-control")).toBe("no-store");
		const status = await json<WakeLinkStatusDto>(page);
		expect(status).toMatchObject({
			gameId: "tf2",
			name: "Test server",
			state: "sleeping",
			wake: { available: true, requiresTurnstile: false },
		});
		expect(JSON.stringify(status)).not.toContain(id);
		expect(JSON.stringify(status)).not.toContain(owner.id);

		expect(await json(wake(t, token))).toMatchObject({ status: "queued" });
		expect(await json(wake(t, token))).toMatchObject({
			status: "already_waking",
		});
		expect(await wakeJobs()).toBe(1);
		// The link is a key, so it stays out of the activity log.
		const log = JSON.stringify(await ActivityLog.find().lean().exec());
		expect(log).toContain("wake_link.created");
		expect(log).not.toContain(token);
	});

	itMongo("a new link replaces the old one, and off means off", async () => {
		const { id, owner, t } = await setup();
		const first = await newLink(t, owner, id);
		const second = await newLink(t, owner, id);
		expect(second).not.toBe(first);
		expect((await look(t, first)).status).toBe(404);
		expect((await wake(t, first)).status).toBe(404);
		expect((await look(t, second)).status).toBe(200);

		expect(
			await json<WakeLinkDto>(
				t.request(owner, "DELETE", `/api/servers/${id}/wake-link`)
			)
		).toEqual({ createdAt: null, url: null });
		expect((await look(t, second)).status).toBe(404);
		expect((await look(t, "nonsense")).status).toBe(404);
		expect(await wakeJobs()).toBe(0);
	});

	itMongo("dies with the server and with a change of owner", async () => {
		const { id, owner, server, t } = await setup();
		const token = await newLink(t, owner, id);
		const next = await createUser("next");
		t.login(next);
		await GameServer.updateOne(
			{ _id: server._id },
			{ $set: { userId: next.id } }
		);
		expect((await look(t, token)).status).toBe(404);
		expect((await wake(t, token)).status).toBe(404);
		expect(
			await json<WakeLinkDto>(
				t.request(next, "GET", `/api/servers/${id}/wake-link`)
			)
		).toEqual({ createdAt: null, url: null });

		const theirs = await newLink(t, next, id);
		await GameServer.updateOne(
			{ _id: server._id },
			{ $set: { status: "deleted" } }
		);
		expect((await look(t, theirs)).status).toBe(404);
		await removeCollaboration(t.deps, id);
		expect(await WakeLink.countDocuments().exec()).toBe(0);
	});

	itMongo("never wakes a suspended or a running server", async () => {
		const { id, owner, server, t } = await setup({ suspendedAt: new Date() });
		const token = await newLink(t, owner, id);
		expect(await json(look(t, token))).toMatchObject({
			wake: { available: false },
		});
		expect(await json(wake(t, token))).toMatchObject({ status: "rejected" });
		await GameServer.updateOne(
			{ _id: server._id },
			{ $set: { powerState: "running", status: "active", suspendedAt: null } }
		);
		expect(await json(wake(t, token))).toMatchObject({ status: "running" });
		expect(await wakeJobs()).toBe(0);
	});

	itMongo("the pause of all starts holds for the link", async () => {
		const { id, owner, t } = await setup(
			{},
			{ config: { startsPaused: true } }
		);
		const token = await newLink(t, owner, id);
		expect(await json(look(t, token))).toMatchObject({
			wake: { available: false },
		});
		expect((await wake(t, token)).status).toBe(503);
		expect(await wakeJobs()).toBe(0);
	});

	itMongo("only who may change the settings handles the link", async () => {
		const { id, server, t } = await setup();
		const member = await createUser("member");
		t.login(member);
		await ServerMember.create({
			invitedBy: server.userId,
			permissions: ["power"],
			serverId: server._id,
			userId: member.id,
		});
		for (const method of ["GET", "POST", "DELETE"] as const) {
			const response = await t.request(
				member,
				method,
				`/api/servers/${id}/wake-link`
			);
			expect(response.status).toBe(403);
		}
		expect(await WakeLink.countDocuments().exec()).toBe(0);
	});
});
