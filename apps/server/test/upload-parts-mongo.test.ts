import { afterAll, beforeAll, describe, expect } from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { FILE_CHUNK_BYTES } from "@alchemy/shared/protocol";
import {
	type StartUploadResponse,
	UPLOAD_FILE_MAX_BYTES,
	UPLOAD_PART_MAX_BYTES,
} from "@alchemy/shared/upload-parts";

import type { TunnelHub } from "../src/tunnel/hub";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

let mongo: TestMongo | null = null;

beforeAll(async () => {
	mongo = await startTestMongo();
	if (mongo) {
		await createDb({ DATABASE_URL: mongo.uri });
		await syncIndexes();
	}
}, 300_000);

afterAll(async () => {
	if (mongo) {
		await closeDb();
		await mongo.stop();
	}
});

const itMongo = mongoTest(() => mongo);

/** A user with a server whose agent records what it is told to do. */
async function world() {
	const calls: { method: string; params: Record<string, unknown> }[] = [];
	const hub = {
		call: (
			_serverId: string,
			method: string,
			params: Record<string, unknown>
		) => {
			calls.push({ method, params });
			return Promise.resolve(
				method === "fs.uploadBegin" ? { uploadId: "agent-1" } : { ok: true }
			);
		},
		connectedServerIds: () => [],
		hasFeature: () => true,
		isConnected: () => true,
	} as unknown as TunnelHub;
	const t = createTestApp({ hub });
	const owner = await createUser("owner");
	const server = await createGameServer(owner.id);
	const serverId = server._id.toString();
	t.login(owner);
	const send = (
		method: string,
		path: string,
		body?: string | Uint8Array<ArrayBuffer>
	) =>
		t.app.request(`/api/servers/${serverId}/files/uploads${path}`, {
			body,
			headers: {
				"content-type":
					typeof body === "string"
						? "application/json"
						: "application/octet-stream",
				"x-test-user": owner.id,
			},
			method,
		});
	const start = (input: Record<string, unknown>) =>
		send("POST", "", JSON.stringify(input));
	return { calls, owner, send, serverId, start, t };
}

describe("a file in parts (#295)", () => {
	itMongo("start, two parts and finish write one file", async () => {
		const { calls, send, serverId, start } = await world();
		const size = FILE_CHUNK_BYTES + 30;
		const started = await start({ name: "big.zip", path: "maps", size });
		expect(started.status).toBe(200);
		const { partMaxBytes, uploadId } =
			(await started.json()) as StartUploadResponse;
		expect(partMaxBytes).toBe(UPLOAD_PART_MAX_BYTES);

		const upload = `/${encodeURIComponent(uploadId)}`;
		const first = new Uint8Array(FILE_CHUNK_BYTES + 10).fill(1);
		const second = new Uint8Array(20).fill(2);
		const answers = [
			await send("PUT", `${upload}?offset=0`, first),
			await send("PUT", `${upload}?offset=${first.byteLength}`, second),
		];
		expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
		const finished = await send("POST", `${upload}/finish`);
		expect(await finished.json()).toEqual({
			ok: true,
			uploaded: ["maps/big.zip"],
		});

		expect(
			calls.map(({ method, params }) => [
				method,
				params.offset ?? params.size ?? null,
			])
		).toEqual([
			["fs.uploadBegin", size],
			["fs.uploadChunk", 0],
			["fs.uploadChunk", FILE_CHUNK_BYTES],
			["fs.uploadChunk", first.byteLength],
			["fs.uploadEnd", null],
		]);
		expect(calls[0]?.params.path).toBe("maps/big.zip");
		const logged = await ActivityLog.find({ serverId, type: "files.upload" })
			.lean()
			.exec();
		expect(logged.map((entry) => entry.message)).toEqual([
			"Uploaded maps/big.zip",
		]);
	});

	itMongo("a canceled upload is dropped on the server", async () => {
		const { calls, send, start } = await world();
		const started = await start({ name: "big.zip", size: 5 });
		const { uploadId } = (await started.json()) as StartUploadResponse;
		const ended = await send("DELETE", `/${encodeURIComponent(uploadId)}`);
		expect(ended.status).toBe(200);
		expect(calls.at(-1)).toEqual({
			method: "fs.uploadAbort",
			params: { uploadId: "agent-1" },
		});
	});

	itMongo("bad names, sizes, parts and ids are refused", async () => {
		const { calls, send, start } = await world();
		const refused = [
			await start({ name: "../escape.zip", size: 5 }),
			await start({ name: "big.zip", size: UPLOAD_FILE_MAX_BYTES + 1 }),
			await start({ name: "big.zip" }),
			await send("PUT", "/made-up?offset=0", new Uint8Array(5)),
			await send("POST", "/made-up/finish"),
			await send("DELETE", "/made-up"),
		];
		expect(refused.map((answer) => answer.status)).toEqual([
			400, 400, 400, 400, 400, 400,
		]);
		expect(calls).toEqual([]);

		const started = await start({ name: "big.zip", size: 5 });
		const { uploadId } = (await started.json()) as StartUploadResponse;
		const upload = `/${encodeURIComponent(uploadId)}`;
		const large = new Uint8Array(UPLOAD_PART_MAX_BYTES + 1);
		expect((await send("PUT", `${upload}?offset=0`, large)).status).toBe(413);
		expect((await send("PUT", upload, new Uint8Array(5))).status).toBe(400);
	});

	itMongo("parts count as uploads of the user", async () => {
		const { owner, send, start, t } = await world();
		const started = await start({ name: "big.zip", size: 5 });
		const { uploadId } = (await started.json()) as StartUploadResponse;
		const taken: (() => void)[] = [];
		for (;;) {
			const release = t.deps.uploads.acquire(owner.id);
			if (!release) {
				break;
			}
			taken.push(release);
		}
		const path = `/${encodeURIComponent(uploadId)}?offset=0`;
		const busy = await send("PUT", path, new Uint8Array(5));
		expect(busy.status).toBe(429);
		expect(busy.headers.get("retry-after")).toBe("3");
		taken.pop()?.();
		expect((await send("PUT", path, new Uint8Array(5))).status).toBe(200);
	});
});
