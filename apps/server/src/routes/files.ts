import { MAX_CONCURRENT_UPLOADS_PER_USER } from "@alchemy/shared/api";
import { FILE_ACTION_MAX_PATHS } from "@alchemy/shared/file-limits";
import {
	FileSearchQuerySchema,
	type FsSearchParams,
} from "@alchemy/shared/file-search";
import { WriteFileInputSchema } from "@alchemy/shared/file-write";
import { LongTasksQuerySchema } from "@alchemy/shared/long-tasks-dto";
import { FILE_CHUNK_BYTES } from "@alchemy/shared/protocol";
import { FolderQuerySchema } from "@alchemy/shared/route-queries";
import { Hono } from "hono";
import { z } from "zod";

import {
	ApiHttpError,
	agentOutdated,
	badRequest,
	rpcErrorToHttp,
	tooManyRequests,
} from "../lib/errors";
import { beginTask, longTask } from "../lib/long-task";
import { urlForLog } from "../lib/redact";
import { extendRequestTimeout } from "../lib/request-timeout";
import { readJson, readQuery } from "../lib/validate";
import { serverFor } from "../services/access";
import { logActivity } from "../services/activity";
import { fileRevision, writeTextFile } from "../services/file-write";
import { listServerTasks, workKey } from "../services/server-tasks";
import { requireUser } from "../services/session";
import { RpcError, rpcTimeoutFor } from "../tunnel/rpc";
import type { AppDeps, AppEnv } from "../types";
import { uploadMultipart } from "./multipart-upload";

export const MAX_UPLOAD_BYTES = 2 * 1024 ** 3;
/** Multipart framing overhead allowance on top of the file bytes. */
const MULTIPART_OVERHEAD = 1024 * 1024;

/** Nobody knows when a running upload ends: the wait a 429 names. */
const UPLOAD_RETRY_SECONDS = 3;
const COPY_DELETE_TIMEOUT_MS = 5 * 60_000;
const MODE_PATTERN = /^[0-7]{3,4}$/;
const HTTP_URL = /^https?:\/\//i;
const NON_PRINTABLE_OR_QUOTE = /[^\x20-\x7e]|["\\]/g;

const PathSchema = z.string().max(4096);
/** The paths of one delete or compress request. */
const ActionPathsSchema = z
	.array(PathSchema.min(1))
	.min(1)
	.max(FILE_ACTION_MAX_PATHS);
const requiredPathQuery = z.object({ path: PathSchema.min(1) });

function contentDisposition(filename: string): string {
	const fallback = filename.replace(NON_PRINTABLE_OR_QUOTE, "_");
	return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

/** `GET …/files/search` query -> `fs.search` params (v7 P7). */
export function fileSearchParams(query: {
	caseSensitive?: boolean;
	content?: string;
	limit: number;
	name?: string;
	root: string;
}): FsSearchParams {
	return {
		caseSensitive: query.caseSensitive ?? false,
		...(query.content === undefined ? {} : { content: query.content }),
		maxResults: query.limit,
		...(query.name === undefined ? {} : { name: query.name }),
		root: query.root,
	};
}

export function createFileRoutes(deps: AppDeps) {
	const { hub } = deps;
	const app = new Hono<AppEnv>();
	app.use("*", requireUser(deps));

	type RouteContext = Parameters<typeof serverFor>[0];
	/** File manager reads need `files.read`. */
	const readable = (c: RouteContext) => serverFor(c, "files.read");
	/** Every mutation needs `files.write`. */
	const writable = (c: RouteContext) => serverFor(c, "files.write");
	const limitWrites = (userId: string, cost = 1) => {
		const wait = deps.limits.files.take(userId, cost);
		if (wait > 0) {
			throw tooManyRequests(wait);
		}
	};
	const activity = (
		serverId: string,
		userId: string,
		type: string,
		message: string,
		metadata?: Record<string, unknown>
	) => {
		// Every change of a file is reported here, so FastDL copies it too.
		deps.fastDl?.filesChanged(serverId);
		return logActivity({ message, metadata, serverId, type, userId });
	};

	/** #150: long jobs that run or just ended, such as an extraction. */
	app.get("/:id/tasks", async (c) => {
		const { serverId } = await serverFor(c, null);
		const { task } = readQuery(c, LongTasksQuerySchema);
		return c.json({
			tasks: await listServerTasks(serverId, {
				taskId: task,
				userId: c.var.user.id,
			}),
		});
	});

	app.get("/:id/files", async (c) => {
		const { serverId } = await readable(c);
		const { path } = readQuery(c, FolderQuerySchema);
		return c.json(await hub.call(serverId, "fs.list", { path }));
	});

	// v7 P7: name / content search (agents with `fs-search`).
	app.get("/:id/files/search", async (c) => {
		const { serverId } = await readable(c);
		const query = readQuery(c, FileSearchQuerySchema);
		if (hub.isConnected(serverId) && !hub.hasFeature(serverId, "fs-search")) {
			throw agentOutdated("fs-search");
		}
		// A walk of up to 20k entries: charged like a write.
		limitWrites(c.var.user.id);
		extendRequestTimeout(c, rpcTimeoutFor("fs.search"));
		return c.json(
			await hub.call(serverId, "fs.search", fileSearchParams(query))
		);
	});

	app.get("/:id/files/content", async (c) => {
		const { serverId } = await readable(c);
		const { path } = readQuery(c, requiredPathQuery);
		const file = await hub.call(serverId, "fs.readText", { path });
		return c.json({ ...file, revision: fileRevision(file.content) });
	});

	app.put("/:id/files/content", async (c) => {
		const { serverId } = await writable(c);
		const body = await readJson(
			c,
			WriteFileInputSchema.extend({
				content: z.string().max(5 * 1024 * 1024),
				path: PathSchema.min(1),
			})
		);
		limitWrites(c.var.user.id);
		const revision = await writeTextFile(hub, serverId, body);
		await activity(
			serverId,
			c.var.user.id,
			"files.write",
			`Edited ${body.path}`,
			{ path: body.path, size: body.content.length }
		);
		return c.json({ ok: true, revision });
	});

	app.post("/:id/files/mkdir", async (c) => {
		const { serverId } = await writable(c);
		const body = await readJson(c, z.object({ path: PathSchema.min(1) }));
		limitWrites(c.var.user.id);
		await hub.call(serverId, "fs.mkdir", body);
		await activity(
			serverId,
			c.var.user.id,
			"files.mkdir",
			`Created folder ${body.path}`,
			body
		);
		return c.json({ ok: true });
	});

	app.post("/:id/files/rename", async (c) => {
		const { serverId } = await writable(c);
		const body = await readJson(
			c,
			z.object({ from: PathSchema.min(1), to: PathSchema.min(1) })
		);
		limitWrites(c.var.user.id);
		await hub.call(serverId, "fs.rename", body);
		await activity(
			serverId,
			c.var.user.id,
			"files.rename",
			`Renamed ${body.from} to ${body.to}`,
			body
		);
		return c.json({ ok: true });
	});

	app.post(
		"/:id/files/copy",
		longTask(async (c) => {
			const { serverId } = await writable(c);
			const body = await readJson(
				c,
				z.object({ from: PathSchema.min(1), to: PathSchema.min(1) })
			);
			limitWrites(c.var.user.id);
			await beginTask(c, {
				key: workKey(serverId, "copy", body.to),
				serverId,
				title: `Copying ${body.from}`,
				userId: c.var.user.id,
			});
			extendRequestTimeout(c, COPY_DELETE_TIMEOUT_MS);
			await hub.call(serverId, "fs.copy", body, {
				timeoutMs: COPY_DELETE_TIMEOUT_MS,
			});
			await activity(
				serverId,
				c.var.user.id,
				"files.copy",
				`Copied ${body.from} to ${body.to}`,
				body
			);
			return c.json({ ok: true });
		})
	);

	app.post("/:id/files/delete", async (c) => {
		const { serverId } = await writable(c);
		const body = await readJson(c, z.object({ paths: ActionPathsSchema }));
		limitWrites(c.var.user.id);
		extendRequestTimeout(c, COPY_DELETE_TIMEOUT_MS);
		await hub.call(serverId, "fs.delete", body, {
			timeoutMs: COPY_DELETE_TIMEOUT_MS,
		});
		await activity(
			serverId,
			c.var.user.id,
			"files.delete",
			body.paths.length === 1
				? `Deleted ${body.paths[0]}`
				: `Deleted ${body.paths.length} items`,
			{ paths: body.paths.slice(0, 50) }
		);
		return c.json({ ok: true });
	});

	app.post("/:id/files/chmod", async (c) => {
		const { serverId } = await writable(c);
		const body = await readJson(
			c,
			z.object({
				mode: z.string().regex(MODE_PATTERN),
				path: PathSchema.min(1),
			})
		);
		limitWrites(c.var.user.id);
		await hub.call(serverId, "fs.chmod", body);
		await activity(
			serverId,
			c.var.user.id,
			"files.chmod",
			`Changed mode of ${body.path} to ${body.mode}`,
			body
		);
		return c.json({ ok: true });
	});

	app.post(
		"/:id/files/compress",
		longTask(async (c) => {
			const { serverId } = await writable(c);
			const body = await readJson(
				c,
				z.object({
					destination: PathSchema.min(1),
					paths: ActionPathsSchema,
				})
			);
			limitWrites(c.var.user.id);
			await beginTask(c, {
				key: workKey(serverId, "compress", body.destination),
				serverId,
				title: `Compressing into ${body.destination}`,
				userId: c.var.user.id,
			});
			extendRequestTimeout(c, rpcTimeoutFor("fs.compress"));
			await hub.call(serverId, "fs.compress", body);
			await activity(
				serverId,
				c.var.user.id,
				"files.compress",
				`Compressed ${body.paths.length} item(s) into ${body.destination}`,
				{
					destination: body.destination,
				}
			);
			return c.json({ ok: true });
		})
	);

	app.post(
		"/:id/files/extract",
		longTask(async (c) => {
			const { serverId } = await writable(c);
			const body = await readJson(
				c,
				z.object({ destination: PathSchema, path: PathSchema.min(1) })
			);
			limitWrites(c.var.user.id);
			await beginTask(c, {
				key: workKey(serverId, "extract", body.path, body.destination),
				serverId,
				title: `Extracting ${body.path}`,
				userId: c.var.user.id,
			});
			extendRequestTimeout(c, rpcTimeoutFor("fs.extract"));
			await hub.call(serverId, "fs.extract", body);
			await activity(
				serverId,
				c.var.user.id,
				"files.extract",
				`Extracted ${body.path} into ${body.destination || "/"}`,
				body
			);
			return c.json({ ok: true });
		})
	);

	app.post(
		"/:id/files/pull",
		longTask(async (c) => {
			const { serverId } = await writable(c);
			const body = await readJson(
				c,
				z.object({
					path: PathSchema.min(1),
					url: z
						.string()
						.url()
						.refine((u) => HTTP_URL.test(u), "Only http(s) URLs are allowed"),
				})
			);
			limitWrites(c.var.user.id);
			await beginTask(c, {
				key: workKey(serverId, "pull", body.path, body.url),
				serverId,
				title: `Downloading ${urlForLog(body.url)}`,
				userId: c.var.user.id,
			});
			extendRequestTimeout(c, rpcTimeoutFor("fs.pull"));
			await hub.call(serverId, "fs.pull", body);
			// #70: every member reads the log; a login or signature stays out.
			const source = urlForLog(body.url);
			await activity(
				serverId,
				c.var.user.id,
				"files.pull",
				`Downloaded ${source} to ${body.path}`,
				{ path: body.path, url: source }
			);
			return c.json({ ok: true });
		})
	);

	app.post("/:id/files/upload", async (c) => {
		const { serverId } = await writable(c);
		const userId = c.var.user.id;
		const { path: dir } = readQuery(c, FolderQuerySchema);
		const declared = Number(c.req.header("content-length") ?? "0");
		if (declared > MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD) {
			throw new ApiHttpError(
				413,
				"too_large",
				"Uploads are limited to 2 GiB per request"
			);
		}
		const contentType = c.req.header("content-type") ?? "";
		const { body } = c.req.raw;
		if (
			!(contentType.toLowerCase().startsWith("multipart/form-data") && body)
		) {
			throw badRequest('Expected multipart/form-data with a "files" field');
		}
		limitWrites(userId, 2);
		if (!hub.isConnected(serverId)) {
			throw rpcErrorToHttp(
				new RpcError("agent_offline", "Agent is not connected")
			);
		}
		const release = deps.uploads.acquire(userId);
		if (!release) {
			throw new ApiHttpError(
				429,
				"upload_limit",
				`At most ${MAX_CONCURRENT_UPLOADS_PER_USER} uploads can run at the same time`,
				{ retryAfterSeconds: UPLOAD_RETRY_SECONDS }
			);
		}
		try {
			const { total, uploaded } = await uploadMultipart({
				body,
				contentType,
				dir,
				hub,
				maxBytes: MAX_UPLOAD_BYTES,
				serverId,
				signal: c.req.raw.signal,
				streaming: hub.hasFeature(serverId, "streaming-upload"),
			});
			await activity(
				serverId,
				userId,
				"files.upload",
				uploaded.length === 1
					? `Uploaded ${uploaded[0]}`
					: `Uploaded ${uploaded.length} files to ${dir || "/"}`,
				{ bytes: total, files: uploaded.slice(0, 50) }
			);
			return c.json({ ok: true, uploaded });
		} finally {
			release();
		}
	});

	app.get("/:id/files/download", async (c) => {
		const { serverId } = await readable(c);
		const { path } = readQuery(c, requiredPathQuery);
		const stat = await hub.call(serverId, "fs.stat", { path });
		if ((stat.linkTo ?? stat.type) !== "file") {
			throw badRequest(
				"Only regular files can be downloaded (compress folders first)"
			);
		}
		const { size } = stat;
		let offset = 0;
		const stream = new ReadableStream<Uint8Array>({
			async pull(controller) {
				try {
					if (offset >= size) {
						controller.close();
						return;
					}
					const chunk = await hub.call(serverId, "fs.readChunk", {
						length: Math.min(FILE_CHUNK_BYTES, size - offset),
						offset,
						path,
					});
					const bytes = Buffer.from(chunk.data, "base64");
					offset += bytes.byteLength;
					if (bytes.byteLength > 0) {
						controller.enqueue(new Uint8Array(bytes));
					}
					if (chunk.eof || bytes.byteLength === 0) {
						controller.close();
					}
				} catch (error) {
					controller.error(error);
				}
			},
		});
		return new Response(stream, {
			headers: {
				"Cache-Control": "no-store",
				"Content-Disposition": contentDisposition(stat.name),
				// Bun answers streamed bodies with chunked encoding and drops Content-Length;
				// X-File-Size carries the size for download progress.
				"Content-Length": String(size),
				"Content-Type": "application/octet-stream",
				"X-Content-Type-Options": "nosniff",
				"X-File-Size": String(size),
			},
		});
	});

	return app;
}
