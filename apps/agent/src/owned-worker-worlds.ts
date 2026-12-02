import type { FsOp, WorldDirScan, WorldScan } from "./owned-ops";
import type { FsWorkerSafeFs } from "./owned-worker-safe-fs";

/**
 * World discovery of the file helper (see `fsWorker`): describe the world
 * candidates of a directory and find the level roots of an extracted archive.
 * Serialized with `Function.prototype.toString`, so it must stay
 * self-contained: no references to anything outside its parameters and
 * globals.
 */
export function fsWorkerWorlds(
	fs: typeof import("node:fs"),
	path: typeof import("node:path"),
	safeFs: FsWorkerSafeFs
) {
	const { agentFail, isDir, lstatOrNull, readdirOrEmpty, readSmall } = safeFs;
	const scanWorldDir = (
		abs: string,
		name: string,
		maxLevelBytes: number
	): WorldDirScan => {
		const levelPath = path.join(abs, "level.dat");
		const level = lstatOrNull(levelPath);
		let levelDat: WorldDirScan["levelDat"] = null;
		if (level?.isFile()) {
			const data = readSmall(levelPath, maxLevelBytes);
			levelDat = {
				data: data ? data.toString("base64") : null,
				mtimeMs: Math.round(level.mtimeMs),
			};
		}
		return {
			hasDimEnd: isDir(path.join(abs, "DIM1")),
			hasDimNether: isDir(path.join(abs, "DIM-1")),
			levelDat,
			name,
		};
	};
	const worldScan = (op: Extract<FsOp, { op: "worldScan" }>): WorldScan => {
		const props = readSmall(op.properties, 1024 * 1024);
		const dirs: WorldDirScan[] = [];
		for (const name of readdirOrEmpty(op.dir).sort().slice(0, op.max)) {
			const abs = path.join(op.dir, name);
			if (isDir(abs)) {
				dirs.push(scanWorldDir(abs, name, op.maxLevelBytes));
			}
		}
		return { dirs, properties: props ? props.toString("utf8") : null };
	};
	const maxScannedEntries = 20_000;
	const hasLevelDat = (dir: string): boolean =>
		lstatOrNull(path.join(dir, "level.dat"))?.isFile() ?? false;
	/** Subdirectories (relative to `root`) of every dir in `rels`. */
	const childDirs = (
		root: string,
		rels: string[],
		budget: { left: number }
	): string[] => {
		const next: string[] = [];
		for (const rel of rels) {
			const names = readdirOrEmpty(path.join(root, rel));
			budget.left -= names.length;
			if (budget.left < 0) {
				agentFail("invalid_params", "The archive has too many entries");
			}
			const dirs = names
				.map((name) => (rel === "" ? name : `${rel}/${name}`))
				.filter((child) => isDir(path.join(root, child)));
			next.push(...dirs);
		}
		return next;
	};
	const findLevelRoots = (
		op: Extract<FsOp, { op: "findLevelRoots" }>
	): string[] => {
		let frontier: string[] = [""];
		const budget = { left: maxScannedEntries };
		for (let depth = 0; depth <= op.maxDepth; depth += 1) {
			const found = frontier.filter((rel) =>
				hasLevelDat(path.join(op.dir, rel))
			);
			if (found.length > 0) {
				return found.sort();
			}
			frontier = childDirs(op.dir, frontier, budget);
		}
		return [];
	};
	return { findLevelRoots, worldScan };
}
