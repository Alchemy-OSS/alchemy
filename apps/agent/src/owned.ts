import { constants } from "node:fs";
import { type FileHandle, open } from "node:fs/promises";
import { RpcErrorCodeSchema } from "@alchemy/shared/protocol";
import { HOUR_MS } from "@alchemy/shared/time";
import { AgentError } from "./errors";
import type { FileIdentity, FsOp, FsOpResult } from "./owned-ops";
import { FS_WORKER_SOURCE } from "./owned-worker";
import type { Owner } from "./owner";

/** The op shape `runFsOps` takes, for callers that build ops themselves. */
export type { FsOp } from "./owned-ops";

const HELPER_TIMEOUT_MS = HOUR_MS;

const HELPER_SCRIPT = `const fs = require("node:fs");
const path = require("node:path");
${FS_WORKER_SOURCE}
Bun.stdin.text().then((text) => {
	let out;
	try {
		const input = JSON.parse(text);
		if (input.uid !== null) {
			process.setgroups([]);
			process.setgid(input.gid);
			process.setuid(input.uid);
			if (process.getuid() !== input.uid || process.geteuid() !== input.uid) {
				throw new Error("failed to drop privileges");
			}
		}
		out = { results: worker(fs, path, input.ops, parts) };
	} catch (error) {
		out = {
			error: {
				code: error && error.code ? String(error.code) : null,
				message: String((error && error.message) || error),
			},
		};
	}
	process.stdout.write(JSON.stringify(out));
});
`;

/** True when file operations must drop to `owner` (agent is root, owner is not). */
export function dropsTo(owner: Owner | null): owner is Owner {
	return (
		owner !== null &&
		owner.uid !== 0 &&
		typeof process.getuid === "function" &&
		process.getuid() === 0
	);
}

/** uid/gid options for spawning an external command as the file owner. */
export function spawnIdentity(owner: Owner | null): {
	gid?: number;
	uid?: number;
} {
	return dropsTo(owner) ? { gid: owner.gid, uid: owner.uid } : {};
}

class FsOpError extends Error {
	readonly code: string | undefined;

	constructor(message: string, code: string | null) {
		super(message);
		this.name = "FsOpError";
		this.code = code ?? undefined;
	}
}

const AGENT_CODE_PREFIX = "agent:";

/** An `agent:<code>` helper error becomes that AgentError; errno codes stay FsOpErrors. */
function helperError(error: { code: string | null; message: string }): Error {
	if (error.code?.startsWith(AGENT_CODE_PREFIX)) {
		const code = RpcErrorCodeSchema.safeParse(
			error.code.slice(AGENT_CODE_PREFIX.length)
		);
		return new AgentError(code.success ? code.data : "internal", error.message);
	}
	return new FsOpError(error.message, error.code);
}

/** Run `ops` in order in the helper (as `owner` when the agent is root). Stops at the first error. */
export async function runFsOps(
	owner: Owner | null,
	ops: FsOp[]
): Promise<FsOpResult[]> {
	if (ops.length === 0) {
		return [];
	}
	const identity = dropsTo(owner) ? owner : null;
	const input = JSON.stringify({
		gid: identity?.gid ?? null,
		ops,
		uid: identity?.uid ?? null,
	});
	const proc = Bun.spawn([process.execPath, "-e", HELPER_SCRIPT], {
		cwd: "/",
		env: { PATH: process.env.PATH ?? "/usr/sbin:/usr/bin:/sbin:/bin" },
		stderr: "pipe",
		stdin: new TextEncoder().encode(input),
		stdout: "pipe",
	});
	const timer = setTimeout(() => proc.kill("SIGKILL"), HELPER_TIMEOUT_MS);
	try {
		const [stdout, stderr, code] = await Promise.all([
			new Response(proc.stdout).text(),
			new Response(proc.stderr).text(),
			proc.exited,
		]);
		let parsed: {
			error?: { code: string | null; message: string };
			results?: FsOpResult[];
		};
		try {
			parsed = JSON.parse(stdout);
		} catch {
			throw new AgentError(
				"internal",
				`File helper failed (exit ${code}): ${stderr.trim().slice(-500)}`
			);
		}
		if (parsed.error) {
			throw helperError(parsed.error);
		}
		return parsed.results ?? [];
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Create `path` as the owner (exclusive, `size` bytes) and open it for
 * writing from this process. The open refuses a symlink as the final
 * component and the opened inode must be the one the helper created, so a
 * concurrently swapped directory cannot redirect the write.
 */
export async function createOwnedFile(
	owner: Owner | null,
	path: string,
	size: number
): Promise<FileHandle> {
	const [created] = await runFsOps(owner, [{ op: "create", path, size }]);
	const identity = created as FileIdentity;
	const handle = await open(
		path,
		// Distinct flag bits, so the sum is the bitwise or.
		constants.O_WRONLY + constants.O_NOFOLLOW
	);
	try {
		const st = await handle.stat({ bigint: true });
		if (
			!st.isFile() ||
			String(st.dev) !== identity.dev ||
			String(st.ino) !== identity.ino
		) {
			throw new AgentError(
				"invalid_path",
				"File changed while it was being created"
			);
		}
		return handle;
	} catch (error) {
		await handle.close();
		throw error;
	}
}

/** Run one read op in the helper (as `owner` when the agent is root). */
export async function runFsRead<T extends FsOpResult>(
	owner: Owner | null,
	op: Extract<
		FsOp,
		{
			op:
				| "readText"
				| "readChunk"
				| "stat"
				| "list"
				| "worldScan"
				| "findLevelRoots"
				| "crashReport"
				| "searchWalk"
				| "searchGrep"
				| "holdsHidden";
		}
	>
): Promise<T> {
	const [result] = await runFsOps(owner, [op]);
	return result as T;
}
