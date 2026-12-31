import { MAX_CONCURRENT_UPLOADS_PER_USER } from "@alchemy/shared/api";
import {
	StartUploadInputSchema,
	UPLOAD_PART_MAX_BYTES,
	UploadPartQuerySchema,
} from "@alchemy/shared/upload-parts";
import type { Hono } from "hono";

import { ApiHttpError, badRequest, tooManyRequests } from "../lib/errors";
import { extendRequestTimeout } from "../lib/request-timeout";
import { openUploadTicket, sealUploadTicket } from "../lib/upload-ticket";
import { readJson, readQuery } from "../lib/validate";
import { serverFor } from "../services/access";
import { logActivity } from "../services/activity";
import { rpcTimeoutFor } from "../tunnel/rpc";
import type { AppDeps, AppEnv } from "../types";
import { ChunkSender, safeTarget } from "./multipart-upload";

/** Nobody knows when a running upload ends: the wait a 429 names. */
const UPLOAD_RETRY_SECONDS = 3;

/** Takes one of the user's upload slots; the answer gives it back. */
export function takeUploadSlot(deps: AppDeps, userId: string): () => void {
	const release = deps.uploads.acquire(userId);
	if (!release) {
		throw new ApiHttpError(
			429,
			"upload_limit",
			`At most ${MAX_CONCURRENT_UPLOADS_PER_USER} uploads can run at the same time`,
			{ retryAfterSeconds: UPLOAD_RETRY_SECONDS }
		);
	}
	return release;
}

/**
 * A large file in parts (#295): start, send each part, finish. The agent
 * writes the parts to a temporary file and puts it in place at the end. A
 * part can be sent again, and an upload nobody goes on with expires there.
 */
export function addUploadPartRoutes(app: Hono<AppEnv>, deps: AppDeps): void {
	const { hub } = deps;
	const secrets = deps.config.platformSecrets;
	type RouteContext = Parameters<typeof serverFor>[0];

	const limit = (userId: string) => {
		const wait = deps.limits.files.take(userId, 1);
		if (wait > 0) {
			throw tooManyRequests(wait);
		}
	};
	const uploadOf = async (c: RouteContext, uploadId: string) => {
		const { serverId } = await serverFor(c, "files.write");
		const ticket = openUploadTicket(
			uploadId,
			{ serverId, userId: c.var.user.id },
			secrets
		);
		if (!ticket) {
			throw badRequest("This is not an upload you started on this server");
		}
		return ticket;
	};

	app.post("/:id/files/uploads", async (c) => {
		const { serverId } = await serverFor(c, "files.write");
		const { name, path: dir, size } = await readJson(c, StartUploadInputSchema);
		const userId = c.var.user.id;
		limit(userId);
		const path = safeTarget(dir, name);
		const { uploadId: agentUploadId } = await hub.call(
			serverId,
			"fs.uploadBegin",
			{ path, size }
		);
		return c.json({
			partMaxBytes: UPLOAD_PART_MAX_BYTES,
			uploadId: sealUploadTicket(
				{ agentUploadId, path, serverId, size, userId },
				secrets
			),
		});
	});

	app.put("/:id/files/uploads/:uploadId", async (c) => {
		const { agentUploadId, serverId, userId } = await uploadOf(
			c,
			c.req.param("uploadId")
		);
		const { offset } = readQuery(c, UploadPartQuerySchema);
		const { body } = c.req.raw;
		if (!body) {
			throw badRequest("Expected the bytes of this part as the body");
		}
		limit(userId);
		const release = takeUploadSlot(deps, userId);
		try {
			const sender = new ChunkSender(hub, serverId, agentUploadId, offset);
			for await (const chunk of body) {
				await sender.push(Buffer.from(chunk));
			}
			await sender.flush();
			return c.json({ ok: true });
		} finally {
			release();
		}
	});

	app.post("/:id/files/uploads/:uploadId/finish", async (c) => {
		const { agentUploadId, path, serverId, size, userId } = await uploadOf(
			c,
			c.req.param("uploadId")
		);
		extendRequestTimeout(c, rpcTimeoutFor("fs.uploadEnd"));
		await hub.call(serverId, "fs.uploadEnd", { uploadId: agentUploadId });
		deps.fastDl?.filesChanged(serverId);
		await logActivity({
			message: `Uploaded ${path}`,
			metadata: { bytes: size, files: [path] },
			serverId,
			type: "files.upload",
			userId,
		});
		return c.json({ ok: true, uploaded: [path] });
	});

	app.delete("/:id/files/uploads/:uploadId", async (c) => {
		const { agentUploadId, serverId } = await uploadOf(
			c,
			c.req.param("uploadId")
		);
		await hub.call(serverId, "fs.uploadAbort", { uploadId: agentUploadId });
		return c.json({ ok: true });
	});
}
