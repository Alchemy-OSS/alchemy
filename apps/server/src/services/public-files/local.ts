import { randomBytes } from "node:crypto";
import {
	lstat,
	mkdir,
	readdir,
	realpath,
	rename,
	rm,
	stat,
} from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";

import { PublicPathError, publicPathSegments, tenantSegments } from "./paths";
import {
	type ByteRange,
	clampRange,
	type PublicFileBody,
	type PublicFileDriver,
	type PublicFileEntry,
	type PublicFileStore,
} from "./types";

/** Prefix of files being written. Names starting with a dot are refused by the path rules, so it cannot clash. */
const TEMP_PREFIX = ".upload-";

const isMissing = (error: unknown): boolean =>
	(error as { code?: unknown } | null)?.code === "ENOENT";

/**
 * Local driver: files in a folder (`<LOCAL_DATA_ROOT>/public-files`), for
 * preview and tests. Each tenant has its own folder.
 *
 * Two checks keep a path inside the tenant folder. First the path rules
 * (`publicPathSegments`) refuse `..`, absolute paths, back slashes and the
 * rest. Then, after joining, the result must still start with the tenant
 * folder, and on disk no part of it may be a link that leads outside.
 */
class LocalPublicFileStore implements PublicFileStore {
	private readonly tenantRoot: string;

	constructor(root: string, tenant: string) {
		const base = resolve(root);
		this.tenantRoot = resolve(base, ...tenantSegments(tenant));
		if (!this.tenantRoot.startsWith(`${base}${sep}`)) {
			throw new PublicPathError("dot_segment");
		}
	}

	/** Absolute path of `path`, proven to be inside the tenant folder. */
	private target(path: string): string {
		const target = resolve(this.tenantRoot, ...publicPathSegments(path));
		if (!target.startsWith(`${this.tenantRoot}${sep}`)) {
			throw new PublicPathError("dot_segment");
		}
		return target;
	}

	/**
	 * Refuse a path whose folder, once links are followed, is outside the
	 * tenant folder. The store never creates links, so this only matters if
	 * something else put one there.
	 */
	private async assertNoEscape(folder: string): Promise<void> {
		let realRoot: string;
		let realFolder: string;
		try {
			realRoot = await realpath(this.tenantRoot);
			realFolder = await realpath(folder);
		} catch (error) {
			if (isMissing(error)) {
				return;
			}
			throw error;
		}
		if (
			realFolder !== realRoot &&
			!realFolder.startsWith(`${realRoot}${sep}`)
		) {
			throw new PublicPathError("dot_segment");
		}
	}

	async put(path: string, body: Blob): Promise<void> {
		const target = this.target(path);
		const folder = dirname(target);
		await mkdir(folder, { recursive: true });
		await this.assertNoEscape(folder);
		const temp = join(
			folder,
			`${TEMP_PREFIX}${randomBytes(8).toString("hex")}`
		);
		try {
			await Bun.write(temp, body);
			await rename(temp, target);
		} catch (error) {
			await rm(temp, { force: true });
			throw error;
		}
	}

	async get(path: string, range?: ByteRange): Promise<PublicFileBody | null> {
		const target = this.target(path);
		let size: number;
		try {
			// lstat: a link is never followed, whatever it points at.
			const info = await lstat(target);
			if (!info.isFile()) {
				return null;
			}
			({ size } = info);
		} catch (error) {
			if (isMissing(error)) {
				return null;
			}
			throw error;
		}
		await this.assertNoEscape(dirname(target));
		const served = clampRange(range, size);
		const file = Bun.file(target);
		if (!served) {
			return {
				length: size,
				range: null,
				stream: file.stream(),
				totalBytes: size,
			};
		}
		return {
			length: served.end - served.start + 1,
			range: served,
			stream: file.slice(served.start, served.end + 1).stream(),
			totalBytes: size,
		};
	}

	async delete(path: string): Promise<void> {
		const target = this.target(path);
		await this.assertNoEscape(dirname(target));
		await rm(target, { force: true });
	}

	async deleteAll(): Promise<number> {
		const entries = await this.list();
		await rm(this.tenantRoot, { force: true, recursive: true });
		return entries.length;
	}

	async list(): Promise<PublicFileEntry[]> {
		const out: PublicFileEntry[] = [];
		const walk = async (folder: string, prefix: string): Promise<void> => {
			let names: import("node:fs").Dirent[];
			try {
				names = await readdir(folder, { withFileTypes: true });
			} catch (error) {
				if (isMissing(error)) {
					return;
				}
				throw error;
			}
			for (const entry of names) {
				if (entry.name.startsWith(".")) {
					continue;
				}
				const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
				if (entry.isDirectory()) {
					await walk(join(folder, entry.name), relative);
				} else if (entry.isFile()) {
					const info = await stat(join(folder, entry.name));
					out.push({
						modifiedAt: info.mtime,
						path: relative,
						sizeBytes: info.size,
					});
				}
			}
		};
		await walk(this.tenantRoot, "");
		return out.sort((a, b) => a.path.localeCompare(b.path));
	}

	async usageBytes(): Promise<number> {
		const entries = await this.list();
		return entries.reduce((sum, entry) => sum + entry.sizeBytes, 0);
	}
}

/** The local driver over `root` (created on first write). */
export function createLocalPublicFileDriver(root: string): PublicFileDriver {
	return {
		forTenant: (tenant) => new LocalPublicFileStore(root, tenant),
		name: "local",
	};
}
