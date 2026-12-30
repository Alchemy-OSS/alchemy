import type { FsOp, FsOpResult } from "./owned-ops";
import { fsWorkerCrash } from "./owned-worker-crash";
import { fsWorkerRead } from "./owned-worker-read";
import { fsWorkerSafeFs } from "./owned-worker-safe-fs";
import { fsWorkerSearch } from "./owned-worker-search";
import { fsWorkerTree } from "./owned-worker-tree";
import { fsWorkerWorlds } from "./owned-worker-worlds";

/**
 * The op families of the helper's body. Each one is self-contained, so the
 * helper script can carry its source text and hand it to `fsWorker`.
 */
const PARTS = {
	crash: fsWorkerCrash,
	read: fsWorkerRead,
	safeFs: fsWorkerSafeFs,
	search: fsWorkerSearch,
	tree: fsWorkerTree,
	worlds: fsWorkerWorlds,
};

type FsWorkerParts = typeof PARTS;

/**
 * The helper's body: runs `ops` in order. It is serialized with
 * `Function.prototype.toString`, so it must stay self-contained: no
 * references to anything outside its parameters and globals.
 */
function fsWorker(
	fs: typeof import("node:fs"),
	path: typeof import("node:path"),
	ops: FsOp[],
	parts: FsWorkerParts
): FsOpResult[] {
	const safeFs = parts.safeFs(fs, path);
	const { describe, list, readChunk, readText } = parts.read(fs, path, safeFs);
	const { holdsHidden, merge, sanitize, treeBytes } = parts.tree(
		fs,
		path,
		safeFs
	);
	const { findLevelRoots, worldScan } = parts.worlds(path, safeFs);
	const { crashReport } = parts.crash(fs, path, safeFs);
	const { searchGrep, searchWalk } = parts.search(fs, path, safeFs);
	const results: FsOpResult[] = [];
	for (const op of ops) {
		let result: FsOpResult = null;
		switch (op.op) {
			case "mkdirp":
				fs.mkdirSync(op.path, { recursive: true });
				break;
			case "mkdir":
				fs.mkdirSync(op.path, { mode: op.mode });
				break;
			case "write":
				try {
					fs.writeFileSync(op.temp, Buffer.from(op.data, "base64"), {
						flag: "wx",
					});
					if (op.mode !== null) {
						fs.chmodSync(op.temp, op.mode);
					}
					if (op.createOnly) {
						// A link, unlike a rename, never replaces its target.
						fs.linkSync(op.temp, op.path);
						fs.rmSync(op.temp, { force: true });
					} else {
						fs.renameSync(op.temp, op.path);
					}
				} catch (error) {
					fs.rmSync(op.temp, { force: true });
					throw error;
				}
				break;
			case "rename":
				fs.renameSync(op.from, op.to);
				break;
			case "copy":
				try {
					fs.cpSync(op.from, op.temp, {
						errorOnExist: true,
						force: false,
						preserveTimestamps: true,
						recursive: true,
						verbatimSymlinks: true,
					});
					if (fs.lstatSync(op.temp).isDirectory()) {
						fs.renameSync(op.temp, op.to);
					} else {
						// A link, unlike a rename, never replaces its target.
						fs.linkSync(op.temp, op.to);
						fs.rmSync(op.temp, { force: true });
					}
				} catch (error) {
					try {
						fs.rmSync(op.temp, { force: true, recursive: true });
					} catch {
						// The sweep of old leftovers removes it later.
					}
					throw error;
				}
				break;
			case "treeBytes":
				result = treeBytes(op.path);
				break;
			case "remove":
				fs.rmSync(op.path, { force: true, recursive: true });
				break;
			case "chmod":
				fs.chmodSync(op.path, op.mode);
				break;
			case "create": {
				const fd = fs.openSync(op.path, "wx", 0o644);
				try {
					if (op.size > 0) {
						fs.ftruncateSync(fd, op.size);
					}
					const st = fs.fstatSync(fd, { bigint: true });
					result = { dev: String(st.dev), ino: String(st.ino) };
				} finally {
					fs.closeSync(fd);
				}
				break;
			}
			case "sanitize":
				result = sanitize(op.dir, op.jail, op.hide, op.noLinks);
				break;
			case "merge":
				result = merge(op.from, op.to, op.hide);
				break;
			case "holdsHidden":
				result = holdsHidden(op.path, op.hide);
				break;
			case "readText":
				result = readText(op);
				break;
			case "readChunk":
				result = readChunk(op);
				break;
			case "stat":
				result = describe(op.path, op.rel, op);
				break;
			case "list":
				result = list(op);
				break;
			case "worldScan":
				result = worldScan(op);
				break;
			case "findLevelRoots":
				result = findLevelRoots(op);
				break;
			case "crashReport":
				result = crashReport(op);
				break;
			case "searchWalk":
				result = searchWalk(op);
				break;
			case "searchGrep":
				result = searchGrep(op);
				break;
			default:
				throw new Error("unknown fs op");
		}
		results.push(result);
	}
	return results;
}

/**
 * JavaScript for the helper script: defines `worker` (the body above) and
 * `parts` (the source of every op family), so the script can call
 * `worker(fs, path, ops, parts)`.
 */
export const FS_WORKER_SOURCE = `const worker = ${fsWorker.toString()};
const parts = {
${Object.entries(PARTS)
	.map(([name, part]) => `\t${name}: ${part.toString()},\n`)
	.join("")}};`;
