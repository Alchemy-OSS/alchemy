/**
 * Pin every catalog game image to the digest its tag currently points at
 * (v3 H5). Reads `imageTag` of each game of the catalog (the definitions
 * live in packages/shared/src/games.ts and games-more.ts), asks the image's
 * registry (Docker Registry HTTP API v2, anonymous pull token; Docker Hub,
 * ghcr.io and any other registry that answers the same way) for the tag's
 * manifest digest and rewrites that game's `image` to
 * `pinImageDigest(imageTag, digest)` (`repo@sha256:…`). The Minecraft Java
 * runtimes in packages/shared/src/java-runtime.ts are bumped the same way.
 *
 * A game whose registry cannot be read (down, rate limited, or it wants a
 * login) is skipped with a message and keeps its current pin; the other
 * games are still handled.
 *
 *   bun scripts/resolve-image-digests.ts            # rewrite games.ts in place
 *   bun scripts/resolve-image-digests.ts --check    # exit 1 when a digest is stale (no write)
 *   bun scripts/resolve-image-digests.ts --list     # print the pinned images (one per line)
 *
 * The weekly `.github/workflows/image-digests.yml` job runs it, smoke-tests
 * the pulled images and opens a PR with the bump. The digest is the
 * multi-arch index (manifest list) digest, so `docker pull` still selects
 * the VM's platform; the script verifies the index offers linux/amd64.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { spawnSync } from "bun";

import type { GameDefinition } from "../packages/shared/src/games";
import {
	GAME_LIST,
	isCoreGameId,
	pinImageDigest,
} from "../packages/shared/src/games";
import { JAVA_RUNTIME_LIST } from "../packages/shared/src/java-runtime";

const sharedSource = (file: string): string =>
	join(import.meta.dir, "..", "packages", "shared", "src", file);

/** Counter-Strike 2 and Team Fortress 2 (two of the first four games). */
export const LEGACY_SOURCE_GAMES_FILE = sharedSource("games-legacy-source.ts");
/** Minecraft Java and Bedrock (two of the first four games). */
export const MINECRAFT_GAMES_FILE = sharedSource("games-minecraft.ts");
/** The definitions of the more-games batch. */
export const MORE_GAMES_FILE = sharedSource("games-more.ts");
/**
 * The games whose image this script pins: the games defined in code. A game
 * template of kind "steam" runs the steam runner image, whose reference is
 * one constant (`STEAM_RUNNER_IMAGE_PLACEHOLDER` in
 * packages/shared/src/game-template-runner.ts) that Infra pins when it
 * builds that image. It has no tag to resolve here.
 */
export const PINNED_GAMES: readonly GameDefinition[] = GAME_LIST.filter(
	(game) => isCoreGameId(game.id)
);
/** Every source file that holds game definitions with an `image`. */
export const GAMES_FILES: readonly string[] = [
	LEGACY_SOURCE_GAMES_FILE,
	MINECRAFT_GAMES_FILE,
	MORE_GAMES_FILE,
];
/**
 * pt-java: the Minecraft Java runtimes (itzg Java tags) are pinned the same
 * way, `image` directly before `imageTag`, so this script bumps them too.
 */
export const JAVA_RUNTIME_FILE = sharedSource("java-runtime.ts");
const DOCKER_HUB = "registry-1.docker.io";
const REQUIRED_PLATFORM = { architecture: "amd64", os: "linux" } as const;
const MANIFEST_ACCEPT = [
	"application/vnd.oci.image.index.v1+json",
	"application/vnd.docker.distribution.manifest.list.v2+json",
	"application/vnd.oci.image.manifest.v1+json",
	"application/vnd.docker.distribution.manifest.v2+json",
].join(", ");
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const AUTH_PARAM = /(\w+)="([^"]*)"/g;
const REGISTRY_HOST = /[.:]|^localhost$/;
const REQUEST_TIMEOUT_MS = 30_000;
const HTTP_UNAUTHORIZED = 401;
const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g;

export interface ImageReference {
	/** Registry host (`registry-1.docker.io` for Docker Hub). */
	readonly registry: string;
	/** Repository path (`library/` added for official Docker Hub images). */
	readonly repository: string;
	readonly tag: string;
}

/** Split a tag reference (`[registry/]repo[:tag]`) into its parts. */
export function parseImageReference(reference: string): ImageReference {
	const withoutDigest = reference.split("@")[0] ?? reference;
	const slash = withoutDigest.indexOf("/");
	const first = slash === -1 ? "" : withoutDigest.slice(0, slash);
	const hasRegistry = REGISTRY_HOST.test(first);
	let registry = DOCKER_HUB;
	if (hasRegistry && first !== "docker.io") {
		registry = first;
	}
	const path = hasRegistry ? withoutDigest.slice(slash + 1) : withoutDigest;
	const colon = path.lastIndexOf(":");
	const name = colon === -1 ? path : path.slice(0, colon);
	const tag = colon === -1 ? "latest" : path.slice(colon + 1);
	const repository =
		registry === DOCKER_HUB && !name.includes("/") ? `library/${name}` : name;
	if (!(name && tag)) {
		throw new Error(`Cannot parse image reference "${reference}"`);
	}
	return { registry, repository, tag };
}

/** Parse a `WWW-Authenticate: Bearer realm="…",service="…",scope="…"` challenge. */
export function parseBearerChallenge(
	header: string | null
): { realm: string; scope?: string; service?: string } | null {
	if (!header?.toLowerCase().startsWith("bearer ")) {
		return null;
	}
	const params: Record<string, string> = {};
	for (const match of header.matchAll(AUTH_PARAM)) {
		if (match[1] && match[2] !== undefined) {
			params[match[1].toLowerCase()] = match[2];
		}
	}
	if (!params.realm) {
		return null;
	}
	return { realm: params.realm, scope: params.scope, service: params.service };
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const anonymousToken = async (
	challenge: { realm: string; scope?: string; service?: string },
	fetchImpl: Fetch
): Promise<string> => {
	const url = new URL(challenge.realm);
	if (challenge.service) {
		url.searchParams.set("service", challenge.service);
	}
	if (challenge.scope) {
		url.searchParams.set("scope", challenge.scope);
	}
	const response = await fetchImpl(url.toString(), {
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	});
	if (!response.ok) {
		throw new Error(`token request to ${url.host} answered ${response.status}`);
	}
	const body = (await response.json()) as {
		access_token?: string;
		token?: string;
	};
	const token = body.token ?? body.access_token;
	if (!token) {
		throw new Error(`token response from ${url.host} has no token`);
	}
	return token;
};

interface ManifestIndex {
	manifests?: Array<{ platform?: { architecture?: string; os?: string } }>;
	mediaType?: string;
}

export interface ResolvedDigest {
	readonly digest: string;
	/** Platforms of the index (empty for a single-platform manifest). */
	readonly platforms: string[];
}

/** Digest of `reference`'s manifest (the multi-arch index when there is one). */
export async function resolveDigest(
	reference: string,
	fetchImpl: Fetch = fetch
): Promise<ResolvedDigest> {
	const image = parseImageReference(reference);
	const url = `https://${image.registry}/v2/${image.repository}/manifests/${image.tag}`;
	const request = (token?: string) =>
		fetchImpl(url, {
			headers: {
				accept: MANIFEST_ACCEPT,
				...(token ? { authorization: `Bearer ${token}` } : {}),
			},
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		});
	let response = await request();
	if (response.status === HTTP_UNAUTHORIZED) {
		const challenge = parseBearerChallenge(
			response.headers.get("www-authenticate")
		);
		if (!challenge) {
			throw new Error(`${reference}: registry requires unsupported auth`);
		}
		response = await request(await anonymousToken(challenge, fetchImpl));
	}
	if (!response.ok) {
		throw new Error(
			`${reference}: manifest request answered ${response.status}`
		);
	}
	const bytes = new Uint8Array(await response.arrayBuffer());
	const body = new TextDecoder().decode(bytes);
	const header = response.headers.get("docker-content-digest");
	const computed = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
	const digest = header ?? computed;
	if (!DIGEST.test(digest)) {
		throw new Error(`${reference}: unexpected digest "${digest}"`);
	}
	if (header && header !== computed) {
		throw new Error(
			`${reference}: Docker-Content-Digest ${header} does not match the manifest body (${computed})`
		);
	}
	const manifest = JSON.parse(body) as ManifestIndex;
	const platforms = (manifest.manifests ?? [])
		.map((entry) => `${entry.platform?.os}/${entry.platform?.architecture}`)
		.filter((platform) => !platform.includes("unknown"));
	if (
		manifest.manifests &&
		!platforms.includes(
			`${REQUIRED_PLATFORM.os}/${REQUIRED_PLATFORM.architecture}`
		)
	) {
		throw new Error(
			`${reference}: the index has no ${REQUIRED_PLATFORM.os}/${REQUIRED_PLATFORM.architecture} image (${platforms.join(", ")})`
		);
	}
	return { digest, platforms };
}

const escapeRegex = (value: string): string =>
	value.replace(REGEX_SPECIAL, "\\$&");

const gameImagePattern = (imageTag: string): RegExp =>
	new RegExp(
		`(\\bimage:\\s*)"[^"]*"(,\\s*imageTag: "${escapeRegex(imageTag)}")`,
		"g"
	);

/** How many games in `source` use `imageTag`. */
export function countGameImages(source: string, imageTag: string): number {
	return source.match(gameImagePattern(imageTag))?.length ?? 0;
}

/**
 * Rewrite the `image` that directly precedes `imageTag: "<tag>"` in the
 * games.ts source. Throws unless exactly one game uses that tag.
 */
export function rewriteGameImage(
	source: string,
	imageTag: string,
	image: string
): string {
	const pattern = gameImagePattern(imageTag);
	const matches = countGameImages(source, imageTag);
	if (matches !== 1) {
		throw new Error(
			`expected exactly one "image" before imageTag "${imageTag}" in the file, found ${matches}`
		);
	}
	return source.replace(pattern, `$1"${image}"$2`);
}

export interface DigestUpdate {
	readonly current: string;
	readonly gameId: string;
	readonly image: string;
	readonly imageTag: string;
}

/** A game whose registry could not be read; its pin stays as it is. */
export interface SkippedImage {
	readonly gameId: string;
	readonly imageTag: string;
	readonly reason: string;
}

/** What the script pins: a catalog game or a Minecraft Java runtime. */
export type PinnedImage = Pick<GameDefinition, "image" | "imageTag"> & {
	readonly id: string;
};

/**
 * Resolve every game (or Java runtime); returns what `image` should be for
 * each. With `onSkip`, an image whose digest cannot be read is reported
 * there and left out, and the run goes on; without it the first failure
 * throws.
 */
export async function planUpdates(
	games: readonly PinnedImage[] = PINNED_GAMES,
	fetchImpl: Fetch = fetch,
	onSkip?: (skipped: SkippedImage) => void
): Promise<DigestUpdate[]> {
	const updates: DigestUpdate[] = [];
	for (const game of games) {
		let digest: string;
		try {
			// biome-ignore lint/performance/noAwaitInLoops: registries rate-limit anonymous pulls; one at a time
			({ digest } = await resolveDigest(game.imageTag, fetchImpl));
		} catch (error) {
			if (!onSkip) {
				throw error;
			}
			onSkip({
				gameId: game.id,
				imageTag: game.imageTag,
				reason: error instanceof Error ? error.message : String(error),
			});
			continue;
		}
		updates.push({
			current: game.image,
			gameId: game.id,
			image: pinImageDigest(game.imageTag, digest),
			imageTag: game.imageTag,
		});
	}
	return updates;
}

/** Apply updates to the games.ts source. */
export function applyUpdates(
	source: string,
	updates: readonly DigestUpdate[]
): string {
	let next = source;
	for (const update of updates) {
		next = rewriteGameImage(next, update.imageTag, update.image);
	}
	return next;
}

/**
 * Apply updates to several source files (path -> text): each update is
 * written to the one file that defines its game. Throws unless exactly one
 * game over all files uses the tag. Returns only the files that changed.
 */
export function applyUpdatesToFiles(
	sources: Readonly<Record<string, string>>,
	updates: readonly DigestUpdate[]
): Record<string, string> {
	const next: Record<string, string> = { ...sources };
	for (const update of updates) {
		const owners = Object.keys(next).filter(
			(file) => countGameImages(next[file] ?? "", update.imageTag) > 0
		);
		const total = owners.reduce(
			(sum, file) => sum + countGameImages(next[file] ?? "", update.imageTag),
			0
		);
		const [owner] = owners;
		if (total !== 1 || owner === undefined) {
			throw new Error(
				`expected exactly one "image" before imageTag "${update.imageTag}" in the game definition files, found ${total}`
			);
		}
		next[owner] = rewriteGameImage(
			next[owner] ?? "",
			update.imageTag,
			update.image
		);
	}
	return Object.fromEntries(
		Object.entries(next).filter(([file, text]) => sources[file] !== text)
	);
}

export async function main(argv: readonly string[]): Promise<number> {
	const mode = argv[0] ?? "--write";
	if (mode === "--list") {
		for (const pinned of [...PINNED_GAMES, ...JAVA_RUNTIME_LIST]) {
			console.log(pinned.image);
		}
		return 0;
	}
	if (mode !== "--write" && mode !== "--check") {
		console.error(
			"Usage: bun scripts/resolve-image-digests.ts [--write | --check | --list]"
		);
		return 2;
	}
	const skipped: SkippedImage[] = [];
	const onSkip = (entry: SkippedImage) => {
		skipped.push(entry);
		console.warn(
			`${entry.gameId}: skipped, ${entry.imageTag} could not be resolved (${entry.reason}). Its current pin is kept.`
		);
	};
	const updates = await planUpdates(PINNED_GAMES, fetch, onSkip);
	const javaUpdates = await planUpdates(JAVA_RUNTIME_LIST, fetch, onSkip);
	const isChanged = (update: DigestUpdate) => update.current !== update.image;
	const changed = updates.filter(isChanged);
	const javaChanged = javaUpdates.filter(isChanged);
	for (const update of [...updates, ...javaUpdates]) {
		const state = isChanged(update) ? "updated" : "unchanged";
		console.log(
			`${update.gameId}: ${update.imageTag} -> ${update.image} (${state})`
		);
	}
	if (skipped.length > 0) {
		console.warn(
			`${skipped.length} image(s) skipped (not checked): ${skipped.map((entry) => entry.gameId).join(", ")}`
		);
	}
	if (mode === "--check") {
		return changed.length + javaChanged.length > 0 ? 1 : 0;
	}
	const written: Record<string, string> =
		changed.length > 0
			? applyUpdatesToFiles(
					Object.fromEntries(
						GAMES_FILES.map((file) => [file, readFileSync(file, "utf8")])
					),
					changed
				)
			: {};
	if (javaChanged.length > 0) {
		written[JAVA_RUNTIME_FILE] = applyUpdates(
			readFileSync(JAVA_RUNTIME_FILE, "utf8"),
			javaChanged
		);
	}
	writeFormatted(written);
	console.log(`${changed.length + javaChanged.length} image digest(s) changed`);
	return 0;
}

/** Write the rewritten files and keep them formatted (long digest references wrap). */
function writeFormatted(written: Readonly<Record<string, string>>): void {
	const files = Object.keys(written);
	if (files.length === 0) {
		return;
	}
	for (const [file, text] of Object.entries(written)) {
		writeFileSync(file, text);
	}
	const format = spawnSync(["bunx", "biome", "format", "--write", ...files], {
		cwd: join(import.meta.dir, ".."),
		stderr: "inherit",
		stdout: "ignore",
	});
	if (format.exitCode !== 0) {
		console.warn(
			`biome format failed; run \`bunx biome format --write\` on ${files.join(", ")}`
		);
	}
}

if (import.meta.main) {
	try {
		process.exitCode = await main(process.argv.slice(2));
	} catch (error) {
		console.error(error instanceof Error ? error.message : error);
		process.exitCode = 1;
	}
}
