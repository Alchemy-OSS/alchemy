import type { FileEntry } from "@alchemy/shared/protocol";

import type { TunnelHub } from "../../src/tunnel/hub";
import { RpcError } from "../../src/tunnel/rpc";

/**
 * An in-memory data volume that answers the agent's file RPCs the way
 * apps/agent/src/fs.ts does (rename refuses an existing destination,
 * delete refuses a missing path, extract merges into the destination,
 * pull creates the parent folders). Used by the SourceMod tests.
 */

export type Files = Record<string, string>;

export class FakeVm {
	/** URL -> archive members (path inside the archive -> content). */
	readonly archives = new Map<string, Files>();
	/** URL -> content of a single file served there. */
	readonly downloads = new Map<string, string>();
	readonly calls: { method: string; params: Record<string, unknown> }[] = [];
	readonly commands: string[] = [];
	private readonly dirs = new Set<string>([""]);
	private readonly files = new Map<string, string>();
	running = false;

	constructor(files: Files = {}) {
		for (const [path, content] of Object.entries(files)) {
			this.write(path, content);
		}
	}

	get hub(): Pick<TunnelHub, "call"> {
		const call = (_serverId: string, method: string, params: unknown) => {
			const args = params as Record<string, unknown>;
			this.calls.push({ method, params: args });
			try {
				return Promise.resolve(this.run(method, args));
			} catch (error) {
				return Promise.reject(error);
			}
		};
		return { call } as unknown as Pick<TunnelHub, "call">;
	}

	/** Every file path on the volume, sorted. */
	paths(): string[] {
		return [...this.files.keys()].sort();
	}

	read(path: string): string | undefined {
		return this.files.get(path);
	}

	has(path: string): boolean {
		return this.files.has(path) || this.dirs.has(path);
	}

	write(path: string, content: string): void {
		const parts = path.split("/");
		for (let depth = 1; depth < parts.length; depth += 1) {
			this.dirs.add(parts.slice(0, depth).join("/"));
		}
		this.files.set(path, content);
	}

	/** What a customer does through the Files tab. */
	move(from: string, to: string): void {
		this.run("fs.rename", { from, to });
	}

	/** What `fs.pull` of `url` writes: a file's content, or a token for an archive. */
	served(url: string): string | undefined {
		return (
			this.downloads.get(url) ?? (this.archives.has(url) ? url : undefined)
		);
	}

	pulled(): string[] {
		return this.calls
			.filter((call) => call.method === "fs.pull")
			.map((call) => String(call.params.url));
	}

	private entry(path: string): FileEntry {
		const isDir = this.dirs.has(path);
		return {
			editable: !isDir,
			mode: isDir ? "755" : "644",
			modifiedAt: 1,
			name: path.split("/").at(-1) ?? "",
			path,
			size: isDir ? 0 : (this.files.get(path) ?? "").length,
			type: isDir ? "directory" : "file",
		};
	}

	private under(path: string): string[] {
		const prefix = path === "" ? "" : `${path}/`;
		return [...this.dirs, ...this.files.keys()].filter(
			(candidate) => candidate !== "" && candidate.startsWith(prefix)
		);
	}

	private missing(path: string): never {
		throw new RpcError("not_found", `No such file or directory: ${path}`);
	}

	private remove(path: string): void {
		for (const child of [path, ...this.under(path)]) {
			this.dirs.delete(child);
			this.files.delete(child);
		}
	}

	private rename(from: string, to: string): void {
		if (!this.has(from)) {
			this.missing(from);
		}
		if (this.has(to)) {
			throw new RpcError("already_exists", "Destination already exists");
		}
		const moved = [from, ...this.under(from)].map((child) => ({
			content: this.files.get(child),
			to: `${to}${child.slice(from.length)}`,
		}));
		this.remove(from);
		for (const item of moved) {
			if (item.content === undefined) {
				this.write(`${item.to}/.keep`, "");
				this.files.delete(`${item.to}/.keep`);
			} else {
				this.write(item.to, item.content);
			}
		}
	}

	private run(method: string, params: Record<string, unknown>): unknown {
		const path = String(params.path ?? "");
		switch (method) {
			case "fs.list": {
				if (!this.dirs.has(path)) {
					this.missing(path);
				}
				const depth = path === "" ? 1 : path.split("/").length + 1;
				return {
					entries: this.under(path)
						.filter((child) => child.split("/").length === depth)
						.map((child) => this.entry(child)),
				};
			}
			case "fs.stat":
				return this.has(path) ? this.entry(path) : this.missing(path);
			case "fs.readText": {
				const content = this.files.get(path);
				return content === undefined
					? this.missing(path)
					: { content, size: content.length };
			}
			case "fs.writeText":
				this.write(path, String(params.content));
				return { ok: true };
			case "fs.chmod":
				return this.has(path) ? { ok: true } : this.missing(path);
			case "fs.rename":
				this.rename(String(params.from), String(params.to));
				return { ok: true };
			case "fs.delete": {
				const paths = params.paths as string[];
				const absent = paths.find((target) => !this.has(target));
				if (absent !== undefined) {
					this.missing(absent);
				}
				for (const target of paths) {
					this.remove(target);
				}
				return { ok: true };
			}
			case "console.command":
				if (!this.running) {
					throw new RpcError("not_running", "The game is not running");
				}
				this.commands.push(String(params.command));
				return { ok: true };
			default:
				return this.transfer(method, path, params);
		}
	}

	/** Downloads, read-backs and unpacking. */
	private transfer(
		method: string,
		path: string,
		params: Record<string, unknown>
	): unknown {
		switch (method) {
			case "fs.pull": {
				const url = String(params.url);
				const content = this.served(url);
				if (content === undefined) {
					throw new RpcError("internal", `Download failed: ${url}`);
				}
				this.write(path, content);
				return { ok: true };
			}
			case "fs.readChunk": {
				const content = this.files.get(path);
				if (content === undefined) {
					return this.missing(path);
				}
				const offset = Number(params.offset);
				const bytes = Buffer.from(content).subarray(
					offset,
					offset + Number(params.length)
				);
				return {
					bytesRead: bytes.byteLength,
					data: bytes.toString("base64"),
					eof: offset + bytes.byteLength >= Buffer.byteLength(content),
					size: Buffer.byteLength(content),
				};
			}
			case "fs.extract": {
				const members = this.archives.get(this.files.get(path) ?? "");
				if (!members) {
					throw new RpcError("invalid_params", "Not a readable archive");
				}
				const destination = String(params.destination);
				for (const [member, content] of Object.entries(members)) {
					this.write(`${destination}/${member}`, content);
				}
				return { ok: true };
			}
			default:
				throw new RpcError("unsupported", `Unexpected RPC ${method}`);
		}
	}
}
