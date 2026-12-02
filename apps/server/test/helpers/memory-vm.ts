import { type FileEntry, RpcErrorCodeSchema } from "@alchemy/shared/protocol";

import type { TunnelHub } from "../../src/tunnel/hub";
import { RpcError } from "../../src/tunnel/rpc";
import { AgentRpcFailure, type RpcHandler } from "./fake-agent";

/**
 * The file RPCs of a game VM over an in-memory data folder: `fs.list`,
 * `fs.pull` (from `downloads`), `fs.readChunk`, `fs.rename` and
 * `fs.delete`, with the agent's `not_found` / `already_exists` refusals.
 * Use `handlers` with `FakeAgent`, or `hub` where a service takes a hub.
 */
export class MemoryVm {
	/** Path relative to the data root -> bytes. Folders are implied by paths. */
	readonly files = new Map<string, Uint8Array>();
	/** URL -> bytes served to `fs.pull`. */
	readonly downloads = new Map<string, Uint8Array>();
	readonly calls: { method: string; params: unknown }[] = [];

	readonly handlers: Record<string, RpcHandler> = {
		"fs.delete": (params) => {
			const { paths } = params as { paths: string[] };
			for (const path of paths) {
				if (!this.exists(path)) {
					throw new AgentRpcFailure("not_found");
				}
			}
			for (const path of paths) {
				for (const key of [...this.files.keys()]) {
					if (key === path || key.startsWith(`${path}/`)) {
						this.files.delete(key);
					}
				}
			}
			return { ok: true };
		},
		"fs.list": (params) => {
			const { path } = params as { path: string };
			if (!this.isDirectory(path)) {
				throw new AgentRpcFailure("not_found");
			}
			return { entries: this.entries(path) };
		},
		"fs.pull": (params) => {
			const { path, url } = params as { path: string; url: string };
			const bytes = this.downloads.get(url);
			if (!bytes) {
				throw new AgentRpcFailure("internal", "download failed");
			}
			this.files.set(path, bytes);
			return { ok: true };
		},
		"fs.readChunk": (params) => {
			const { length, offset, path } = params as {
				length: number;
				offset: number;
				path: string;
			};
			const bytes = this.files.get(path);
			if (!bytes) {
				throw new AgentRpcFailure("not_found");
			}
			const chunk = bytes.subarray(offset, offset + length);
			return {
				bytesRead: chunk.byteLength,
				data: Buffer.from(chunk).toString("base64"),
				eof: offset + chunk.byteLength >= bytes.byteLength,
				size: bytes.byteLength,
			};
		},
		"fs.rename": (params) => {
			const { from, to } = params as { from: string; to: string };
			const bytes = this.files.get(from);
			if (!bytes) {
				throw new AgentRpcFailure("not_found");
			}
			if (this.exists(to)) {
				throw new AgentRpcFailure("already_exists");
			}
			this.files.delete(from);
			this.files.set(to, bytes);
			return { ok: true };
		},
	};

	/** A hub that answers from `handlers` (agent refusals become `RpcError`). */
	readonly hub: Pick<TunnelHub, "call"> = {
		call: (async (_serverId: string, method: string, params: unknown) => {
			this.calls.push({ method, params });
			const handler = this.handlers[method];
			if (!handler) {
				throw new RpcError("unsupported", method);
			}
			try {
				return await handler(params);
			} catch (error) {
				if (error instanceof AgentRpcFailure) {
					throw new RpcError(
						RpcErrorCodeSchema.parse(error.code),
						error.message
					);
				}
				throw error;
			}
		}) as TunnelHub["call"],
	};

	/** File paths, sorted (handy for assertions). */
	paths(): string[] {
		return [...this.files.keys()].sort();
	}

	private exists(path: string): boolean {
		return this.files.has(path) || this.isDirectory(path);
	}

	private isDirectory(path: string): boolean {
		return [...this.files.keys()].some((key) => key.startsWith(`${path}/`));
	}

	private entries(dir: string): FileEntry[] {
		const names = new Map<string, FileEntry["type"]>();
		for (const key of this.files.keys()) {
			if (!key.startsWith(`${dir}/`)) {
				continue;
			}
			const [name = "", ...rest] = key.slice(dir.length + 1).split("/");
			names.set(name, rest.length > 0 ? "directory" : "file");
		}
		return [...names].map(([name, type]) => ({
			editable: false,
			mode: "644",
			modifiedAt: 1_700_000_000_000,
			name,
			path: `${dir}/${name}`,
			size:
				type === "file"
					? (this.files.get(`${dir}/${name}`)?.byteLength ?? 0)
					: 0,
			type,
		}));
	}
}
