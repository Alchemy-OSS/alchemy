import { mkdir, open, rm } from "node:fs/promises";
import { join } from "node:path";
import type { FastDlFile } from "@alchemy/db/models/fast-dl.model";
import type { FastDlSkipReason } from "@alchemy/shared/fastdl";
import { FILE_CHUNK_BYTES } from "@alchemy/shared/protocol";

import type { TunnelHub } from "../../tunnel/hub";
import { RpcError } from "../../tunnel/rpc";
import type { PublicFileStore } from "../public-files/types";
import { type Compressor, MAX_PACKED_SOURCE_BYTES } from "./compress";
import { contentMatches, PACKED_SUFFIX } from "./content";
import type { FastDlSource } from "./scan";

export interface CopyDeps {
	compress: Compressor;
	hub: Pick<TunnelHub, "call">;
	/** Empty folder of this run. */
	folder: string;
	serverId: string;
	store: PublicFileStore;
}

/** The file is not published, for a reason its owner can read. */
class SkipFile extends Error {
	readonly reason: FastDlSkipReason;

	constructor(reason: FastDlSkipReason) {
		super(`Not published: ${reason}`);
		this.name = "SkipFile";
		this.reason = reason;
	}
}

/** Copy the file to `target`, checking its type on the first chunk. */
async function download(
	deps: CopyDeps,
	source: FastDlSource,
	target: string
): Promise<void> {
	const file = await open(target, "w", 0o600);
	try {
		let offset = 0;
		while (offset < source.size || offset === 0) {
			const chunk = await deps.hub.call(deps.serverId, "fs.readChunk", {
				length: FILE_CHUNK_BYTES,
				offset,
				path: source.path,
			});
			const bytes = Buffer.from(chunk.data, "base64");
			if (offset === 0 && !contentMatches(source.name, bytes, source.size)) {
				throw new SkipFile("content");
			}
			offset += bytes.byteLength;
			if (
				chunk.size !== source.size ||
				bytes.byteLength === 0 ||
				offset > source.size
			) {
				throw new SkipFile("changed");
			}
			const { bytesWritten } = await file.write(bytes);
			if (bytesWritten !== bytes.byteLength) {
				throw new Error("The copy could not be written to the disk");
			}
		}
	} finally {
		await file.close();
	}
}

/** The file must still be the plain file that was listed. */
async function assertSame(deps: CopyDeps, source: FastDlSource): Promise<void> {
	const now = await deps.hub.call(deps.serverId, "fs.stat", {
		path: source.path,
	});
	if (
		now.type !== "file" ||
		now.size !== source.size ||
		now.modifiedAt !== source.modifiedAt
	) {
		throw new SkipFile("changed");
	}
}

async function publish(
	deps: CopyDeps,
	source: FastDlSource
): Promise<FastDlFile> {
	const raw = join(deps.folder, "raw");
	const packed = join(deps.folder, "packed");
	await download(deps, source, raw);
	await assertSame(deps, source);
	const isPacked =
		source.size <= MAX_PACKED_SOURCE_BYTES &&
		(await deps.compress(raw, packed));
	const body = Bun.file(isPacked ? packed : raw);
	const storedAs = isPacked ? `${source.name}${PACKED_SUFFIX}` : source.name;
	await deps.store.put(storedAs, body);
	return {
		modifiedAt: source.modifiedAt,
		name: source.name,
		source: source.path,
		sourceSize: source.size,
		storedAs,
		storedBytes: body.size,
	};
}

/** Publish one file, or say why it is skipped. Connection problems are thrown. */
export async function copyFile(
	deps: CopyDeps,
	source: FastDlSource
): Promise<{ file: FastDlFile } | { skipped: FastDlSkipReason }> {
	await mkdir(deps.folder, { recursive: true });
	try {
		return { file: await publish(deps, source) };
	} catch (error) {
		if (error instanceof SkipFile) {
			return { skipped: error.reason };
		}
		if (error instanceof RpcError && error.code === "not_found") {
			return { skipped: "changed" };
		}
		throw error;
	} finally {
		await rm(deps.folder, { force: true, recursive: true });
	}
}
