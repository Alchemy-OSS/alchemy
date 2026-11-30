import type { GameDefinition } from "./games";
import { compareMinecraftVersions } from "./versions";

/**
 * Java runtime choice for Minecraft Java servers (Pterodactyl's
 * "Docker image" switch, done the Alchemy way). The choice is the
 * `JAVA_RUNTIME` startup variable of the catalog (group `runtime`, never
 * passed to the container); the control plane turns it into the image of
 * the runtime config (`resolveJavaRuntime`). The agent pulls whatever image
 * the config names and recreates the container when it changes, so a new
 * choice applies on the next start.
 *
 * Images: the itzg/minecraft-server Java tags, read 29 Nov 2026 from
 * https://docker-minecraft-server.readthedocs.io/en/latest/versions/java/
 * and Docker Hub. Each is pinned by its multi-arch index digest the way
 * scripts/resolve-image-digests.ts pins the catalog (`image` directly
 * before `imageTag`, so its `rewriteGameImage` can bump this file too).
 * `latest` was Java 25 on that date (same digest as `java25`). Each
 * digest's Java was checked in its image config (`JAVA_VERSION` env and
 * the `org.opencontainers.image.version` label).
 */

/**
 * Java of the catalog image (`GAMES["minecraft-java"].image`): its config
 * says `JAVA_VERSION=jdk-25.0.4.1+1`, label `java25` (read 29 Nov 2026).
 * The weekly digest bump follows the `latest` tag, which moves to the Java
 * the newest Minecraft needs: update this when that changes.
 */
export const CATALOG_JAVA_MAJOR = 25;

/** Startup variable that holds the choice. */
export const JAVA_RUNTIME_VARIABLE = "JAVA_RUNTIME";
/** Value of {@link JAVA_RUNTIME_VARIABLE} that picks the Java for the version. */
export const AUTOMATIC_JAVA_RUNTIME = "auto";

export const JAVA_RUNTIME_IDS = [
	"java8",
	"java16",
	"java17",
	"java21",
	"java25",
] as const;
export type JavaRuntimeId = (typeof JAVA_RUNTIME_IDS)[number];
export type JavaRuntimeChoice = typeof AUTOMATIC_JAVA_RUNTIME | JavaRuntimeId;

export interface JavaRuntime {
	/**
	 * The image ships its own CurseForge API key. itzg docs: on the java8,
	 * java11 and java16 tags, AUTO_CURSEFORGE needs CF_API_KEY set by the
	 * user, and Alchemy never passes that key into the container.
	 */
	readonly curseforge: boolean;
	readonly id: JavaRuntimeId;
	/** Digest-pinned reference the agent pulls. */
	readonly image: string;
	/** Tag reference the digest was read from (never pulled). */
	readonly imageTag: string;
	readonly label: string;
	readonly major: number;
}

export const JAVA_RUNTIMES: Record<JavaRuntimeId, JavaRuntime> = {
	java8: {
		curseforge: false,
		id: "java8",
		image:
			"itzg/minecraft-server@sha256:0c2235209b6774892af89430f1f40479dcd8c2d04cf3d47b7df8922d0574cdb2",
		imageTag: "itzg/minecraft-server:java8",
		label: "Java 8",
		major: 8,
	},
	java16: {
		curseforge: false,
		id: "java16",
		image:
			"itzg/minecraft-server@sha256:30c6fdca52226d2cbd4fef624da3ce1d59cde81f6f225ea623ae528be2076270",
		imageTag: "itzg/minecraft-server:java16",
		label: "Java 16",
		major: 16,
	},
	java17: {
		curseforge: true,
		id: "java17",
		image:
			"itzg/minecraft-server@sha256:9423e4239cc249da06f1aba8ee87d5a299b6f633491b9b58236d2f1526e97727",
		imageTag: "itzg/minecraft-server:java17",
		label: "Java 17",
		major: 17,
	},
	java21: {
		curseforge: true,
		id: "java21",
		image:
			"itzg/minecraft-server@sha256:52a82bdbc7732ec9c6a406f86f76a7e52e2f2aa7c7a46b0322915646759be053",
		imageTag: "itzg/minecraft-server:java21",
		label: "Java 21",
		major: 21,
	},
	java25: {
		curseforge: true,
		id: "java25",
		image:
			"itzg/minecraft-server@sha256:f4375fbbc3e5f797c394856739ea664442d2b5c647470d2c9c7735a96406f8d3",
		imageTag: "itzg/minecraft-server:java25",
		label: "Java 25",
		major: 25,
	},
};

export const JAVA_RUNTIME_LIST: readonly JavaRuntime[] = JAVA_RUNTIME_IDS.map(
	(id) => JAVA_RUNTIMES[id]
);

/** Options of the `JAVA_RUNTIME` variable, "auto" first. */
export const JAVA_RUNTIME_CHOICES: readonly JavaRuntimeChoice[] = [
	AUTOMATIC_JAVA_RUNTIME,
	...JAVA_RUNTIME_IDS,
];

export function isJavaRuntimeId(value: string): value is JavaRuntimeId {
	return (JAVA_RUNTIME_IDS as readonly string[]).includes(value);
}

/** The offered runtime for a Java major, if any. */
export function javaRuntimeForMajor(major: number): JavaRuntime | undefined {
	return JAVA_RUNTIME_LIST.find((runtime) => runtime.major === major);
}

/** The smallest offered runtime at or above `major` (null above the newest). */
export function javaRuntimeAtLeast(major: number): JavaRuntime | null {
	return JAVA_RUNTIME_LIST.find((runtime) => runtime.major >= major) ?? null;
}

/**
 * Java each Minecraft release needs, from Mojang's own launcher metadata:
 * `javaVersion.majorVersion` of every version JSON listed in
 * https://piston-meta.mojang.com/mc/game/version_manifest_v2.json (read for
 * all releases on 29 Nov 2026). First release of each step, newest first:
 * 26.1 to 26.3 need 25, 1.20.5 to 1.21.11 need 21, 1.18 to 1.20.4 need
 * 17, 1.17 and 1.17.1 need 16, everything older needs 8. Add a row when
 * Mojang raises it again. Versions newer than the table (27 and up) are
 * unknown, so "Automatic" keeps the catalog image for them, like LATEST.
 */
const MOJANG_JAVA_STEPS: readonly { from: string; major: number | null }[] = [
	{ from: "27", major: null },
	{ from: "26.1", major: 25 },
	{ from: "1.20.5", major: 21 },
	{ from: "1.18", major: 17 },
	{ from: "1.17", major: 16 },
	{ from: "0", major: 8 },
];

/**
 * Release numbers only: "1.20.5-pre1" -> "1.20.5", "26.1-snapshot-1" ->
 * "26.1" (pre-releases need their release's Java). Needs a dot, so week
 * snapshots ("24w14a") do not match.
 */
const RELEASE_NUMBERS = /^(\d+(?:\.\d+){1,2})(?:$|[-_ ])/;

/**
 * Java the given Minecraft version needs per Mojang, or null for
 * "LATEST", "SNAPSHOT", week snapshots ("24w14a"), versions newer than the
 * table and anything unparseable.
 */
export function minecraftJavaMajor(version: string): number | null {
	const numbers = RELEASE_NUMBERS.exec(version.trim())?.[1];
	if (!numbers) {
		return null;
	}
	for (const step of MOJANG_JAVA_STEPS) {
		if (compareMinecraftVersions(numbers, step.from) >= 0) {
			return step.major;
		}
	}
	return null;
}

/**
 * itzg `TYPE`s whose modpack picks its own Minecraft version (VERSION is
 * not what runs), so "Automatic" cannot know the Java and keeps the
 * catalog image. MODRINTH too: the modpack install pins the pack build
 * (`MODRINTH_VERSION`) and leaves `VERSION` as it was before the pack.
 */
const MODPACK_PICKS_VERSION = new Set(["AUTO_CURSEFORGE", "FTBA", "MODRINTH"]);
/** itzg docs note 1: Java 16 is the version recommended for PaperMC 1.16.5. */
const JAVA16_RECOMMENDED = new Set(["PAPER", "PURPUR"]);

/**
 * The Java "Automatic" picks for a server type and version, or null to
 * keep the catalog image (latest Minecraft, modpacks that pick their own
 * version, unknown versions).
 */
export function automaticJavaMajor(input: {
	type: string;
	version: string;
}): number | null {
	const type = input.type.trim().toUpperCase();
	if (MODPACK_PICKS_VERSION.has(type)) {
		return null;
	}
	const major = minecraftJavaMajor(input.version);
	if (
		major === 8 &&
		JAVA16_RECOMMENDED.has(type) &&
		compareMinecraftVersions(input.version.trim(), "1.16.5") === 0
	) {
		return 16;
	}
	return major;
}

export type JavaRuntimeSource = "automatic" | "catalog" | "manual";

export interface ResolvedJavaRuntime {
	/** The stored choice ("auto" when unset or unknown). */
	choice: JavaRuntimeChoice;
	/** Image for the runtime config. */
	image: string;
	/** Java major of `image` ({@link CATALOG_JAVA_MAJOR} for the catalog image). */
	major: number;
	/**
	 * "manual": the user's pick; "automatic": picked for the version;
	 * "catalog": the game's own image (latest Minecraft, unknown version, or
	 * a version that needs the catalog image's own Java).
	 */
	source: JavaRuntimeSource;
}

function effectiveValue(
	game: GameDefinition,
	variables: Readonly<Record<string, string>>,
	key: string
): string {
	const value = variables[key];
	if (value !== undefined && value !== "") {
		return value;
	}
	return game.variables.find((variable) => variable.key === key)?.default ?? "";
}

/** The stored choice of a server (unknown values read as "auto"). */
export function javaRuntimeChoice(
	variables: Readonly<Partial<Record<string, string>>>
): JavaRuntimeChoice {
	const value = (variables[JAVA_RUNTIME_VARIABLE] ?? "").trim();
	return isJavaRuntimeId(value) ? value : AUTOMATIC_JAVA_RUNTIME;
}

/** Whether a game offers the Java choice (it has the `JAVA_RUNTIME` variable). */
export function gameHasJavaRuntime(game: GameDefinition): boolean {
	return game.variables.some(
		(variable) => variable.key === JAVA_RUNTIME_VARIABLE
	);
}

/**
 * Image and Java of a server's runtime config. Games without the
 * `JAVA_RUNTIME` variable always get their catalog image (read only
 * `image` for them: `major` is the Minecraft catalog's).
 */
export function resolveJavaRuntime(
	game: GameDefinition,
	variables: Readonly<Record<string, string>>
): ResolvedJavaRuntime {
	const catalog: ResolvedJavaRuntime = {
		choice: AUTOMATIC_JAVA_RUNTIME,
		image: game.image,
		major: CATALOG_JAVA_MAJOR,
		source: "catalog",
	};
	if (!gameHasJavaRuntime(game)) {
		return catalog;
	}
	const choice = javaRuntimeChoice(variables);
	if (choice !== AUTOMATIC_JAVA_RUNTIME) {
		const runtime = JAVA_RUNTIMES[choice];
		return {
			choice,
			image: runtime.image,
			major: runtime.major,
			source: "manual",
		};
	}
	const major = automaticJavaMajor({
		type: effectiveValue(game, variables, "TYPE"),
		version: effectiveValue(game, variables, "VERSION"),
	});
	const runtime = major === null ? undefined : javaRuntimeForMajor(major);
	// The catalog image already runs that Java: keep it, so servers on the
	// newest Minecraft get no second image and no container recreate.
	if (!runtime || runtime.major === CATALOG_JAVA_MAJOR) {
		return catalog;
	}
	return {
		choice,
		image: runtime.image,
		major: runtime.major,
		source: "automatic",
	};
}

/**
 * Why a combination cannot run, or null. CurseForge modpacks need an
 * image with its own CurseForge key (Java 17 or newer, itzg docs).
 */
export function javaRuntimeIssue(
	game: GameDefinition,
	variables: Readonly<Record<string, string>>
): string | null {
	if (!gameHasJavaRuntime(game)) {
		return null;
	}
	const choice = javaRuntimeChoice(variables);
	if (choice === AUTOMATIC_JAVA_RUNTIME || JAVA_RUNTIMES[choice].curseforge) {
		return null;
	}
	const type = effectiveValue(game, variables, "TYPE").trim().toUpperCase();
	if (type !== "AUTO_CURSEFORGE") {
		return null;
	}
	return `CurseForge modpacks need Java 17 or newer here. Pick Automatic, Java 17, Java 21 or Java 25 instead of ${JAVA_RUNTIMES[choice].label}.`;
}

/** "Java 17", or "Java" when the major is unknown. */
export function javaLabel(major: number | null): string {
	return major === null ? "Java" : `Java ${major}`;
}
