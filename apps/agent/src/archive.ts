import { dirname, join } from "node:path";
import {
	type ArchiveLimits,
	assertArchiveFits,
	extractLimits,
} from "./archive-scan";
import { AgentError } from "./errors";
import { createLogger } from "./log";
import { spawnIdentity } from "./owned";
import type { OwnerScope } from "./owned-ops";
import { configuredHiddenNames, hiddenMarkers, type SafePath } from "./paths";
import { exec, lastLine, randomId } from "./util";

const WINDOWS_DRIVE = /^[a-zA-Z]:\//;

const log = createLogger("archive");

export type ArchiveKind = "zip" | "tar";

const ZIP_EXT = /\.zip$/i;
const TAR_EXT = /\.(tar|tar\.gz|tgz|tar\.xz|txz|tar\.bz2|tbz2?|tar\.zst)$/i;
const COMPRESS_TAR_EXT = /\.(tar\.gz|tgz)$/i;
const COMPRESS_PLAIN_TAR_EXT = /\.tar$/i;
const ARCHIVE_TIMEOUT_MS = 60 * 60 * 1000;

export function archiveKind(name: string): ArchiveKind | null {
	if (ZIP_EXT.test(name)) {
		return "zip";
	}
	if (TAR_EXT.test(name)) {
		return "tar";
	}
	return null;
}

/** The deepest folder that holds every root-relative path ("" = the root). */
export function commonParent(rels: readonly string[]): string {
	const [first = [], ...others] = rels.map((rel) =>
		rel.split("/").slice(0, -1)
	);
	const differs = first.findIndex((segment, index) =>
		others.some((folder) => folder[index] !== segment)
	);
	return first.slice(0, differs === -1 ? first.length : differs).join("/");
}

/**
 * Create a .zip / .tar.gz / .tgz / .tar archive of root-relative sources (as
 * the owner). Names in it start at the folder that holds all the sources, so
 * extracting into that folder puts every item back in its place.
 */
export async function compressPaths(
	scope: OwnerScope,
	sources: SafePath[],
	destAbs: string
): Promise<void> {
	const { root } = scope;
	const identity = spawnIdentity(scope.owner());
	const isZip = ZIP_EXT.test(destAbs);
	const isTarGz = COMPRESS_TAR_EXT.test(destAbs);
	const isTar = COMPRESS_PLAIN_TAR_EXT.test(destAbs);
	if (!(isZip || isTarGz || isTar)) {
		throw new AgentError(
			"invalid_params",
			"Destination must end with .zip, .tar.gz, .tgz or .tar"
		);
	}
	// Relative names prefixed with ./ so none can be mistaken for an option.
	const parent = commonParent(sources.map((s) => s.rel));
	const cut = parent === "" ? 0 : parent.length + 1;
	const names = sources.map((s) => `./${s.rel.slice(cut)}`);
	const base = join(root, parent);
	const temp = join(
		dirname(destAbs),
		`.alchemy-tmp-${randomId()}${isZip ? ".zip" : ".tar"}`
	);
	try {
		let result: Awaited<ReturnType<typeof exec>>;
		if (isZip) {
			result = await exec(
				[
					"zip",
					"-r",
					"-y",
					"-q",
					temp,
					...names,
					"-x",
					...hiddenMarkers().map((marker) => `*${marker}*`),
				],
				{ ...identity, cwd: base, timeoutMs: ARCHIVE_TIMEOUT_MS }
			);
		} else {
			result = await exec(
				[
					"tar",
					isTarGz ? "-czf" : "-cf",
					temp,
					...hiddenMarkers().map((marker) => `--exclude=*${marker}*`),
					"-C",
					base,
					"--",
					...names,
				],
				{ ...identity, timeoutMs: ARCHIVE_TIMEOUT_MS }
			);
		}
		// tar exits 1 when files changed while being read (live game data).
		const ok = result.code === 0 || (!isZip && result.code === 1);
		if (!ok) {
			throw new AgentError(
				"internal",
				`Compression failed: ${lastLine(result.stderr) || `exit ${result.code}`}`
			);
		}
		await scope.runOps([{ from: temp, op: "rename", to: destAbs }]);
	} finally {
		await scope.runOps([{ op: "remove", path: temp }]);
	}
}

/** True when an archive member name is absolute or contains a `..` segment. */
export function isUnsafeMemberName(name: string): boolean {
	if (name.includes("\0")) {
		return true;
	}
	const normalized = name.replaceAll("\\", "/");
	if (normalized.startsWith("/") || WINDOWS_DRIVE.test(normalized)) {
		return true;
	}
	return normalized.split("/").includes("..");
}

/** Member names of an archive, listed as the data owner (v3 H3). */
async function listMembers(
	archive: string,
	kind: ArchiveKind,
	identity: { gid?: number; uid?: number }
): Promise<string[]> {
	const options = { ...identity, timeoutMs: ARCHIVE_TIMEOUT_MS };
	const result =
		kind === "zip"
			? await exec(["unzip", "-Z1", archive], options)
			: await exec(["tar", "-tf", archive], options);
	if (result.code !== 0) {
		throw new AgentError(
			"invalid_params",
			`Not a readable ${kind} archive: ${lastLine(result.stderr) || `exit ${result.code}`}`
		);
	}
	return result.stdout.split("\n").filter((line) => line.length > 0);
}

export interface ExtractOptions {
	archive: string;
	destination: string;
	/** Archive format when the extension does not tell (`.mcworld` is a zip). */
	kind?: ArchiveKind;
	/** Override the size/entry limits (tests); defaults to {@link extractLimits}. */
	limits?: ArchiveLimits;
	/** Real path of the data root; the staging dir is created directly inside it. */
	root: string;
}

/**
 * Zip-slip safe extraction: list + validate, extract to staging, sanitize,
 * merge. Everything that writes runs as the data owner (see owned.ts).
 */
export async function extractArchive(
	scope: OwnerScope,
	options: ExtractOptions
): Promise<void> {
	const identity = spawnIdentity(scope.owner());
	const kind = options.kind ?? archiveKind(options.archive);
	if (!kind) {
		throw new AgentError(
			"unsupported",
			"Unsupported archive type (use .zip, .tar, .tar.gz or .tgz)"
		);
	}
	// Zip-bomb guard: refuse archives that expand past the limits or the
	// free space at the destination before writing anything.
	await assertArchiveFits(
		options.archive,
		kind,
		options.limits ?? (await extractLimits(options.destination)),
		scope.owner()
	);
	const members = await listMembers(options.archive, kind, identity);
	const unsafe = members.find(isUnsafeMemberName);
	if (unsafe !== undefined) {
		throw new AgentError(
			"invalid_params",
			`Archive contains an unsafe path: ${unsafe.slice(0, 200)}`
		);
	}
	const staging = join(options.root, `.alchemy-extract-${randomId()}`);
	await scope.runOps([{ mode: 0o700, op: "mkdir", path: staging }]);
	try {
		const result =
			kind === "zip"
				? await exec(["unzip", "-q", "-o", options.archive, "-d", staging], {
						...identity,
						timeoutMs: ARCHIVE_TIMEOUT_MS,
					})
				: await exec(
						[
							"tar",
							"-xf",
							options.archive,
							"-C",
							staging,
							"--no-same-owner",
							"--no-same-permissions",
							"--no-overwrite-dir",
						],
						{ ...identity, timeoutMs: ARCHIVE_TIMEOUT_MS }
					);
		// unzip exit 1 = warnings only.
		const ok = result.code === 0 || (kind === "zip" && result.code === 1);
		if (!ok) {
			throw new AgentError(
				"internal",
				`Extraction failed: ${lastLine(result.stderr) || `exit ${result.code}`}`
			);
		}
		// Protected names (AGENT_HIDDEN_NAMES) are never created or replaced by
		// an archive, and on a server that has them the archive's symlinks are
		// dropped too, so none can point the game at a protected file.
		const hide = [...configuredHiddenNames()];
		const [, sanitized, merged] = await scope.runOps([
			{ mode: 0o755, op: "chmod", path: staging },
			{
				dir: staging,
				hide,
				jail: staging,
				noLinks: hide.length > 0,
				op: "sanitize",
			},
			{ from: staging, hide, op: "merge", to: options.destination },
		]);
		const skipped =
			(typeof sanitized === "number" ? sanitized : 0) +
			(typeof merged === "number" ? merged : 0);
		if (skipped > 0) {
			log.warn("skipped unsafe archive entries", { skipped });
		}
	} finally {
		await scope.runOps([{ op: "remove", path: staging }]);
	}
}
