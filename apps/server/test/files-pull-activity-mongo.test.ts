import { describe, expect, test } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";

import { REDACTED, urlForLog } from "../src/lib/redact";
import {
	migratePulledLinkActivity,
	scrubPulledLink,
} from "../src/migrations/pulled-link-activity";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { FakeAgent } from "./helpers/fake-agent";
import { registerMongoSuite } from "./helpers/mongo-suite";

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer],
});

describe("urlForLog (#70)", () => {
	test("keeps scheme, host and path only", () => {
		expect(
			urlForLog(
				"https://alice:hunter2@files.example.com:8443/pack/a.jar?X-Amz-Signature=abc&token=def#frag"
			)
		).toBe("https://files.example.com:8443/pack/a.jar");
		expect(urlForLog("http://example.com/a.jar")).toBe(
			"http://example.com/a.jar"
		);
	});

	test("an unparsable link keeps nothing", () => {
		expect(urlForLog("not a link")).toBe(REDACTED);
	});
});

describe("POST /files/pull activity (#70)", () => {
	itMongo(
		"the agent gets the whole link, the activity log never sees its login or signature",
		async () => {
			const t = createTestApp();
			const owner = await createUser("owner");
			const server = await createGameServer(owner.id);
			const id = server._id.toString();
			const agent = new FakeAgent(t.deps.hub, id, {
				handlers: { "fs.pull": () => ({ ok: true }) },
			});
			await agent.connect();
			const url =
				"https://alice:hunter2@bucket.example.com/world.zip?X-Amz-Signature=s3cr3t#part";
			const res = await t.request(
				owner,
				"POST",
				`/api/servers/${id}/files/pull`,
				{ path: "imports", url }
			);
			expect(res.status).toBe(200);
			const pull = agent.calls.find((call) => call.method === "fs.pull")
				?.params as { url: string } | undefined;
			expect(pull?.url).toBe(url);

			const entry = await ActivityLog.findOne({ type: "files.pull" }).lean();
			const stored = JSON.stringify(entry);
			for (const secret of ["alice", "hunter2", "s3cr3t", "#part"]) {
				expect(stored).not.toContain(secret);
			}
			expect(entry?.message).toBe(
				"Downloaded https://bucket.example.com/world.zip to imports"
			);
			expect(entry?.metadata).toEqual({
				path: "imports",
				url: "https://bucket.example.com/world.zip",
			});
		}
	);
});

describe("old files.pull rows (#89 L8)", () => {
	const OLD =
		"https://alice:hunter2@bucket.example.com/world.zip?X-Amz-Signature=s3cr3t#part";

	test("cuts the link in the message and the metadata", () => {
		expect(scrubPulledLink(`Downloaded ${OLD} to imports`, OLD)).toEqual({
			message: "Downloaded https://bucket.example.com/world.zip to imports",
			url: "https://bucket.example.com/world.zip",
		});
	});

	itMongo("the boot migration rewrites rows from before #70 once", async () => {
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id);
		await ActivityLog.create({
			message: `Downloaded ${OLD} to imports`,
			metadata: { path: "imports", url: OLD },
			serverId: server._id,
			type: "files.pull",
			userId: owner.id,
		});
		expect(await migratePulledLinkActivity()).toBe(1);
		const entry = await ActivityLog.findOne({ type: "files.pull" }).lean();
		const stored = JSON.stringify(entry);
		for (const secret of ["alice", "hunter2", "s3cr3t", "#part"]) {
			expect(stored).not.toContain(secret);
		}
		expect(entry?.metadata).toEqual({
			path: "imports",
			url: "https://bucket.example.com/world.zip",
		});
		expect(await migratePulledLinkActivity()).toBe(0);
	});
});
