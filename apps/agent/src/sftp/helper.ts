import type { Subprocess } from "bun";
import { createLogger } from "../log";
import { dropsTo } from "../owned";
import type { Owner } from "../owner";
import { INTERNAL_MARKERS } from "../paths";
import type { HelperInit, HelperRequest, HelperResult } from "./helper-types";
import { sftpWorker } from "./worker";

/**
 * Per-session SFTP file helper (v4 F9). One long-lived child per SSH
 * connection drops to the game's uid/gid before touching anything (the
 * same containment as the file manager's owned helper, see owned.ts) and
 * answers newline-delimited JSON requests. Paths are virtual SFTP paths
 * ("/" = the data root): `..` is clamped at the root, internal agent files
 * are invisible, and the deepest existing ancestor is realpath()ed so a
 * symlink can never lead outside the root. A symlink swapped in after the
 * check can only reach what the game uid can already reach.
 */

const log = createLogger("sftp");

/** Max bytes per READ answer. */
export const SFTP_READ_MAX_BYTES = 256 * 1024;
/** Open file/dir handles per session. */
export const SFTP_MAX_HANDLES = 256;
/** Entries per READDIR answer. */
export const SFTP_READDIR_BATCH = 128;

const HELPER_SCRIPT = `const fs = require("node:fs");
const path = require("node:path");
const sftpWorker = ${sftpWorker.toString()};
const reply = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
(async () => {
	const decoder = new TextDecoder();
	let buffer = "";
	let handle = null;
	const onLine = (line) => {
		if (handle === null) {
			const init = JSON.parse(line);
			if (init.uid !== null) {
				process.setgroups([]);
				process.setgid(init.gid);
				process.setuid(init.uid);
				if (process.getuid() !== init.uid || process.geteuid() !== init.uid) {
					throw new Error("failed to drop privileges");
				}
			}
			process.umask(0o022);
			handle = sftpWorker(fs, path, init);
			reply({ ready: true });
			return;
		}
		const request = JSON.parse(line);
		try {
			reply({ id: request.id, ok: true, result: handle(request) });
		} catch (error) {
			reply({
				code: error && error.code ? String(error.code) : "EIO",
				id: request.id,
				message: String((error && error.message) || error),
				ok: false,
			});
		}
	};
	for await (const chunk of Bun.stdin.stream()) {
		buffer += decoder.decode(chunk, { stream: true });
		let index = buffer.indexOf("\\n");
		while (index !== -1) {
			const line = buffer.slice(0, index);
			buffer = buffer.slice(index + 1);
			if (line.length > 0) {
				onLine(line);
			}
			index = buffer.indexOf("\\n");
		}
	}
	process.exit(0);
})().catch((error) => {
	process.stderr.write(String((error && error.stack) || error));
	process.exit(1);
});
`;

/** An errno-style failure from the helper (`code` = ENOENT, EACCES, ...). */
export class HelperError extends Error {
	readonly code: string;

	constructor(code: string, message: string) {
		super(message);
		this.name = "HelperError";
		this.code = code;
	}
}

interface Pending {
	reject: (error: Error) => void;
	resolve: (result: HelperResult) => void;
}

/** Parent side of one helper process. */
export class SftpFsHelper {
	private readonly proc: Subprocess<"pipe", "pipe", "pipe">;
	private readonly pending = new Map<number, Pending>();
	private seq = 0;
	private closed = false;
	private readonly ready: Promise<void>;

	private constructor(init: HelperInit) {
		this.proc = Bun.spawn([process.execPath, "-e", HELPER_SCRIPT], {
			cwd: "/",
			env: { PATH: process.env.PATH ?? "/usr/sbin:/usr/bin:/sbin:/bin" },
			stderr: "pipe",
			stdin: "pipe",
			stdout: "pipe",
		});
		let markReady: () => void = () => undefined;
		let markFailed: (error: Error) => void = () => undefined;
		this.ready = new Promise<void>((resolve, reject) => {
			markReady = resolve;
			markFailed = reject;
		});
		this.ready.catch(() => undefined);
		this.readReplies(markReady).catch(() => undefined);
		this.proc.exited.then(
			(code) => this.onExit(code, markFailed),
			() => this.onExit(null, markFailed)
		);
		this.proc.stdin.write(`${JSON.stringify(init)}\n`);
		this.proc.stdin.flush();
	}

	/** Spawn a helper for the data root, as `owner` when the agent is root. */
	static async start(options: {
		owner: Owner | null;
		root: string;
		write: boolean;
	}): Promise<SftpFsHelper> {
		const identity = dropsTo(options.owner) ? options.owner : null;
		const helper = new SftpFsHelper({
			gid: identity?.gid ?? null,
			hide: [...INTERNAL_MARKERS],
			maxHandles: SFTP_MAX_HANDLES,
			readdirBatch: SFTP_READDIR_BATCH,
			root: options.root,
			uid: identity?.uid ?? null,
			write: options.write,
		});
		await helper.ready;
		return helper;
	}

	private async onExit(
		code: number | null,
		markFailed: (error: Error) => void
	): Promise<void> {
		const stderr = await new Response(this.proc.stderr).text().catch(() => "");
		if (!this.closed) {
			log.warn("sftp helper exited", { code, stderr: stderr.slice(-300) });
		}
		this.closed = true;
		this.fail(new HelperError("EIO", "The file helper stopped"));
		markFailed(new HelperError("EIO", "The file helper did not start"));
	}

	private async readReplies(markReady: () => void): Promise<void> {
		const decoder = new TextDecoder();
		let buffer = "";
		for await (const chunk of this.proc.stdout) {
			buffer += decoder.decode(chunk, { stream: true });
			let index = buffer.indexOf("\n");
			while (index !== -1) {
				const line = buffer.slice(0, index);
				buffer = buffer.slice(index + 1);
				this.onReply(line, markReady);
				index = buffer.indexOf("\n");
			}
		}
	}

	private onReply(line: string, markReady: () => void): void {
		let message: {
			code?: string;
			id?: number;
			message?: string;
			ok?: boolean;
			ready?: boolean;
			result?: HelperResult;
		};
		try {
			message = JSON.parse(line);
		} catch {
			return;
		}
		if (message.ready) {
			markReady();
			return;
		}
		const entry =
			message.id === undefined ? undefined : this.pending.get(message.id);
		if (!(entry && message.id !== undefined)) {
			return;
		}
		this.pending.delete(message.id);
		if (message.ok) {
			entry.resolve(message.result ?? null);
		} else {
			entry.reject(
				new HelperError(message.code ?? "EIO", message.message ?? "I/O error")
			);
		}
	}

	private fail(error: Error): void {
		for (const [id, entry] of this.pending) {
			this.pending.delete(id);
			entry.reject(error);
		}
	}

	call<T extends HelperResult>(request: HelperRequest): Promise<T> {
		if (this.closed) {
			return Promise.reject(new HelperError("EIO", "Session closed"));
		}
		this.seq += 1;
		const id = this.seq;
		return new Promise<T>((resolve, reject) => {
			this.pending.set(id, {
				reject,
				resolve: resolve as (result: HelperResult) => void,
			});
			try {
				this.proc.stdin.write(`${JSON.stringify({ ...request, id })}\n`);
				this.proc.stdin.flush();
			} catch (error) {
				this.pending.delete(id);
				reject(
					new HelperError(
						"EIO",
						error instanceof Error ? error.message : "write failed"
					)
				);
			}
		});
	}

	/** Stop the helper (closes every handle it holds). */
	close(): void {
		if (this.closed) {
			return;
		}
		this.closed = true;
		this.fail(new HelperError("EIO", "Session closed"));
		try {
			this.proc.stdin.end();
		} catch {
			// already gone
		}
		this.proc.kill("SIGKILL");
	}
}
