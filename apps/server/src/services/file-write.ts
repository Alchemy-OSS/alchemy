import { createHash } from "node:crypto";

import {
	FILE_CHANGED_CODE,
	FILE_EXISTS_CODE,
	type WriteFileInput,
} from "@alchemy/shared/file-write";

import { conflict } from "../lib/errors";
import type { TunnelHub } from "../tunnel/hub";
import { RpcError } from "../tunnel/rpc";

type Hub = Pick<TunnelHub, "call">;

/** What a read answers besides the text when the file is no longer readable as text. */
const UNREADABLE = new Set(["not_found", "too_large", "unsupported"]);

/** Names the content of a text file (see `@alchemy/shared/file-write`). */
export function fileRevision(content: string): string {
	return createHash("sha256").update(content, "utf8").digest("base64url");
}

/** The revision in the file now; null when it is gone or not text any more. */
async function currentRevision(
	hub: Hub,
	serverId: string,
	path: string
): Promise<string | null> {
	try {
		const { content } = await hub.call(serverId, "fs.readText", { path });
		return fileRevision(content);
	} catch (error) {
		if (error instanceof RpcError && UNREADABLE.has(error.code)) {
			return null;
		}
		throw error;
	}
}

async function assertAbsent(
	hub: Hub,
	serverId: string,
	path: string
): Promise<void> {
	try {
		await hub.call(serverId, "fs.stat", { path });
	} catch (error) {
		if (error instanceof RpcError && error.code === "not_found") {
			return;
		}
		throw error;
	}
	throw conflict("A file with that name exists", FILE_EXISTS_CODE);
}

/**
 * Write a text file for a client. The checks run here and not only in the
 * agent, so they also hold on servers whose agent is older; a change in the
 * moment between check and write is not seen.
 */
export async function writeTextFile(
	hub: Hub,
	serverId: string,
	input: WriteFileInput
): Promise<string> {
	const { content, createOnly, expectedRevision, path } = input;
	if (createOnly) {
		await assertAbsent(hub, serverId, path);
	} else if (
		expectedRevision !== undefined &&
		(await currentRevision(hub, serverId, path)) !== expectedRevision
	) {
		throw conflict(
			"This file was changed since you opened it",
			FILE_CHANGED_CODE
		);
	}
	await hub.call(serverId, "fs.writeText", {
		content,
		...(createOnly ? { createOnly } : {}),
		path,
	});
	return fileRevision(content);
}
