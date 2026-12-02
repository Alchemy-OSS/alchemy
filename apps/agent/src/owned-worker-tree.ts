import type { FsWorkerSafeFs } from "./owned-worker-safe-fs";

/**
 * Whole-tree ops of the file helper (see `fsWorker`), run on an extracted
 * archive or a restored backup: remove what could escape the jail, then
 * merge the tree into its destination.
 * Serialized with `Function.prototype.toString`, so it must stay
 * self-contained: no references to anything outside its parameters and
 * globals.
 */
export function fsWorkerTree(
	fs: typeof import("node:fs"),
	path: typeof import("node:path"),
	safeFs: FsWorkerSafeFs
) {
	const { within } = safeFs;
	/** Returns 1 when the entry was removed, otherwise the count below it. */
	const sanitizeEntry = (entry: string, jail: string): number => {
		const st = fs.lstatSync(entry);
		if (st.isSymbolicLink()) {
			const target = fs.readlinkSync(entry);
			const resolved = path.resolve(path.dirname(entry), target);
			if (path.isAbsolute(target) || !within(resolved, jail)) {
				fs.unlinkSync(entry);
				return 1;
			}
			return 0;
		}
		if (st.isDirectory()) {
			return sanitize(entry, jail);
		}
		if (st.isFile()) {
			// Strip setuid/setgid, keep permission and sticky bits.
			// biome-ignore lint/suspicious/noBitwiseOperators: file mode bits
			if (st.mode & 0o6000) {
				// biome-ignore lint/suspicious/noBitwiseOperators: file mode bits
				fs.chmodSync(entry, st.mode & 0o1777);
			}
			return 0;
		}
		fs.rmSync(entry, { force: true });
		return 1;
	};
	function sanitize(dir: string, jail: string): number {
		let skipped = 0;
		for (const name of fs.readdirSync(dir)) {
			skipped += sanitizeEntry(path.join(dir, name), jail);
		}
		return skipped;
	}
	const merge = (from: string, to: string): void => {
		for (const name of fs.readdirSync(from)) {
			const src = path.join(from, name);
			const dst = path.join(to, name);
			const srcStat = fs.lstatSync(src);
			let dstStat: ReturnType<typeof fs.lstatSync> | null = null;
			try {
				dstStat = fs.lstatSync(dst);
			} catch {
				dstStat = null;
			}
			if (dstStat === null || dstStat === undefined) {
				fs.renameSync(src, dst);
			} else if (srcStat.isDirectory() && dstStat.isDirectory()) {
				merge(src, dst);
			} else {
				fs.rmSync(dst, { force: true, recursive: true });
				fs.renameSync(src, dst);
			}
		}
	};
	return { merge, sanitize };
}
