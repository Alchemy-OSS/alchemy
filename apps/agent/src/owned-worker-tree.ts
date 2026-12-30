import type { FsWorkerSafeFs } from "./owned-worker-safe-fs";

/** What `sanitize` removes besides entries that could escape the jail. */
interface SanitizeRules {
	hide: readonly string[];
	jail: string;
	noLinks: boolean;
}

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
	const { lstatOrNull, within } = safeFs;
	const isHiddenName = (name: string, hide: readonly string[]): boolean =>
		hide.some((fragment) => fragment.length > 0 && name.includes(fragment));
	/**
	 * True when `dir` is a real directory with an entry named like a `hide`
	 * fragment anywhere below it. Directory entries are typed from the
	 * listing itself, so no symlink is ever followed.
	 */
	const holdsHidden = (dir: string, hide: readonly string[]): boolean => {
		if (hide.length === 0 || !lstatOrNull(dir)?.isDirectory()) {
			return false;
		}
		const pending = [dir];
		while (pending.length > 0) {
			const current = pending.pop() as string;
			for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
				if (isHiddenName(entry.name, hide)) {
					return true;
				}
				if (entry.isDirectory()) {
					pending.push(path.join(current, entry.name));
				}
			}
		}
		return false;
	};
	const treeBytes = (top: string): number => {
		const st = fs.lstatSync(top);
		if (!st.isDirectory()) {
			return st.size;
		}
		let total = 0;
		const pending = [top];
		while (pending.length > 0) {
			const current = pending.pop() as string;
			for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
				const abs = path.join(current, entry.name);
				if (entry.isDirectory()) {
					pending.push(abs);
				} else if (entry.isFile()) {
					// A file that vanished meanwhile needs no space.
					total += lstatOrNull(abs)?.size ?? 0;
				}
			}
		}
		return total;
	};
	/** Returns 1 when the entry was removed, otherwise the count below it. */
	const sanitizeEntry = (entry: string, rules: SanitizeRules): number => {
		if (isHiddenName(path.basename(entry), rules.hide)) {
			fs.rmSync(entry, { force: true, recursive: true });
			return 1;
		}
		const st = fs.lstatSync(entry);
		if (st.isSymbolicLink()) {
			const target = fs.readlinkSync(entry);
			const resolved = path.resolve(path.dirname(entry), target);
			if (
				rules.noLinks ||
				path.isAbsolute(target) ||
				!within(resolved, rules.jail)
			) {
				fs.unlinkSync(entry);
				return 1;
			}
			return 0;
		}
		if (st.isDirectory()) {
			return sanitizeTree(entry, rules);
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
	function sanitizeTree(dir: string, rules: SanitizeRules): number {
		let skipped = 0;
		for (const name of fs.readdirSync(dir)) {
			skipped += sanitizeEntry(path.join(dir, name), rules);
		}
		return skipped;
	}
	/**
	 * Strip what could escape `jail` below `dir`. Entries named like a
	 * `hide` fragment are removed, and with `noLinks` every symlink is.
	 */
	const sanitize = (
		dir: string,
		jail: string,
		hide: readonly string[] = [],
		noLinks = false
	): number => sanitizeTree(dir, { hide, jail, noLinks });
	/**
	 * Move the entries of `from` into `to`; returns how many were left out.
	 * Entries named like a `hide` fragment are never moved, and an entry of
	 * `to` that holds one is never replaced.
	 */
	const merge = (
		from: string,
		to: string,
		hide: readonly string[] = []
	): number => {
		let skipped = 0;
		for (const name of fs.readdirSync(from)) {
			const src = path.join(from, name);
			const dst = path.join(to, name);
			if (isHiddenName(name, hide)) {
				skipped += 1;
				continue;
			}
			const srcStat = fs.lstatSync(src);
			const dstStat = lstatOrNull(dst);
			if (dstStat === null) {
				fs.renameSync(src, dst);
			} else if (srcStat.isDirectory() && dstStat.isDirectory()) {
				skipped += merge(src, dst, hide);
			} else if (holdsHidden(dst, hide)) {
				skipped += 1;
			} else {
				fs.rmSync(dst, { force: true, recursive: true });
				fs.renameSync(src, dst);
			}
		}
		return skipped;
	};
	return { holdsHidden, merge, sanitize, treeBytes };
}
