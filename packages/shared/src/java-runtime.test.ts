import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
	CrashSignatureMatchDtoSchema,
	crashSignatureMatches,
	JAVA_VERSION_SIGNATURE_ID,
	javaSwitchSuggestion,
	matchCrashSignatures,
} from "./crashes";
import {
	GAMES,
	imageRepository,
	isDigestPinnedImage,
	resolveGameEnv,
} from "./games";
import {
	AUTOMATIC_JAVA_RUNTIME,
	automaticJavaMajor,
	CATALOG_JAVA_MAJOR,
	gameHasJavaRuntime,
	JAVA_RUNTIME_CHOICES,
	JAVA_RUNTIME_LIST,
	JAVA_RUNTIME_VARIABLE,
	JAVA_RUNTIMES,
	javaRuntimeAtLeast,
	javaRuntimeIssue,
	minecraftJavaMajor,
	resolveJavaRuntime,
} from "./java-runtime";

const java = GAMES["minecraft-java"];

describe("Mojang's Java per Minecraft version", () => {
	// javaVersion.majorVersion from piston-meta, read 29 Nov 2026.
	const cases: [string, number][] = [
		["1.7.10", 8],
		["1.12.2", 8],
		["1.16.5", 8],
		["1.17", 16],
		["1.17.1", 16],
		["1.18", 17],
		["1.18.2", 17],
		["1.20.4", 17],
		["1.20.5", 21],
		["1.20.6", 21],
		["1.21.1", 21],
		["1.21.11", 21],
		["26.1", 25],
		["26.1.2", 25],
		["26.3", 25],
	];
	for (const [version, major] of cases) {
		test(`${version} needs Java ${major}`, () => {
			expect(minecraftJavaMajor(version)).toBe(major);
		});
	}

	test("pre-releases take their release's Java", () => {
		expect(minecraftJavaMajor("1.20.5-pre1")).toBe(21);
		expect(minecraftJavaMajor("1.20.5-rc1")).toBe(21);
		expect(minecraftJavaMajor("26.1-snapshot-1")).toBe(25);
		expect(minecraftJavaMajor("26.4-pre-2")).toBe(25);
		expect(minecraftJavaMajor("1.17-pre1")).toBe(16);
	});

	test("moving targets and week snapshots are unknown", () => {
		for (const version of ["LATEST", "SNAPSHOT", "", "24w14a", "abc", "26"]) {
			expect(minecraftJavaMajor(version)).toBeNull();
		}
	});
});

describe("Automatic", () => {
	test("uses Mojang's Java for the version", () => {
		expect(automaticJavaMajor({ type: "FORGE", version: "1.12.2" })).toBe(8);
		expect(automaticJavaMajor({ type: "FORGE", version: "1.20.1" })).toBe(17);
		expect(automaticJavaMajor({ type: "FABRIC", version: "1.21.4" })).toBe(21);
		expect(automaticJavaMajor({ type: "VANILLA", version: "1.16.5" })).toBe(8);
	});

	test("Paper and Purpur 1.16.5 get Java 16 (itzg note)", () => {
		expect(automaticJavaMajor({ type: "PAPER", version: "1.16.5" })).toBe(16);
		expect(automaticJavaMajor({ type: "purpur", version: "1.16.5" })).toBe(16);
		expect(automaticJavaMajor({ type: "PAPER", version: "1.16.4" })).toBe(8);
	});

	test("modpacks that pick their own version keep the catalog image", () => {
		expect(
			automaticJavaMajor({ type: "AUTO_CURSEFORGE", version: "1.12.2" })
		).toBeNull();
		expect(automaticJavaMajor({ type: "FTBA", version: "1.12.2" })).toBeNull();
		expect(automaticJavaMajor({ type: "MODRINTH", version: "1.20.1" })).toBe(
			17
		);
	});
});

describe("resolveJavaRuntime", () => {
	test("a new server (no overrides) keeps the catalog image", () => {
		expect(resolveJavaRuntime(java, {})).toEqual({
			choice: AUTOMATIC_JAVA_RUNTIME,
			image: java.image,
			major: CATALOG_JAVA_MAJOR,
			source: "catalog",
		});
	});

	test("Automatic picks the Java tag for an exact version", () => {
		const resolved = resolveJavaRuntime(java, {
			TYPE: "FORGE",
			VERSION: "1.20.1",
		});
		expect(resolved.source).toBe("automatic");
		expect(resolved.major).toBe(17);
		expect(resolved.image).toBe(JAVA_RUNTIMES.java17.image);
	});

	test("a manual choice wins over the version", () => {
		const resolved = resolveJavaRuntime(java, {
			[JAVA_RUNTIME_VARIABLE]: "java8",
			VERSION: "1.21.4",
		});
		expect(resolved).toEqual({
			choice: "java8",
			image: JAVA_RUNTIMES.java8.image,
			major: 8,
			source: "manual",
		});
	});

	test("unknown values read as Automatic", () => {
		expect(
			resolveJavaRuntime(java, { [JAVA_RUNTIME_VARIABLE]: "java99" }).choice
		).toBe(AUTOMATIC_JAVA_RUNTIME);
	});

	test("other games always get their catalog image", () => {
		for (const game of [GAMES["minecraft-bedrock"], GAMES.cs2, GAMES.tf2]) {
			expect(gameHasJavaRuntime(game)).toBe(false);
			expect(
				resolveJavaRuntime(game, { [JAVA_RUNTIME_VARIABLE]: "java8" }).image
			).toBe(game.image);
		}
	});
});

describe("images", () => {
	test("every runtime is the itzg image pinned by digest", () => {
		for (const runtime of JAVA_RUNTIME_LIST) {
			expect(isDigestPinnedImage(runtime.image)).toBe(true);
			expect(isDigestPinnedImage(runtime.imageTag)).toBe(false);
			expect(imageRepository(runtime.image)).toBe(imageRepository(java.image));
			expect(runtime.imageTag).toBe(`itzg/minecraft-server:${runtime.id}`);
			expect(String(runtime.id)).toBe(`java${runtime.major}`);
		}
	});

	test("the file keeps the digest script's image / imageTag layout", () => {
		// scripts/resolve-image-digests.ts rewriteGameImage: `image` directly before `imageTag`.
		const source = readFileSync(
			join(import.meta.dir, "java-runtime.ts"),
			"utf8"
		);
		for (const runtime of JAVA_RUNTIME_LIST) {
			const pattern = new RegExp(
				`\\bimage:\\s*"[^"]*",\\s*imageTag: "${runtime.imageTag}"`,
				"g"
			);
			expect(source.match(pattern)?.length).toBe(1);
		}
	});

	test("CurseForge keys only in Java 17 and newer (itzg docs)", () => {
		for (const runtime of JAVA_RUNTIME_LIST) {
			expect(runtime.curseforge).toBe(runtime.major >= 17);
		}
	});

	test("javaRuntimeAtLeast rounds up to an offered runtime", () => {
		expect(javaRuntimeAtLeast(11)?.id).toBe("java16");
		expect(javaRuntimeAtLeast(22)?.id).toBe("java25");
		expect(javaRuntimeAtLeast(26)).toBeNull();
	});
});

describe("catalog variable", () => {
	const variable = java.variables.find((v) => v.key === JAVA_RUNTIME_VARIABLE);

	test("JAVA_RUNTIME is an editable enum in the runtime group", () => {
		expect(variable?.type).toBe("enum");
		expect(variable?.group).toBe("runtime");
		expect(variable?.userEditable).toBe(true);
		expect(variable?.default).toBe(AUTOMATIC_JAVA_RUNTIME);
		expect(variable?.options).toEqual([...JAVA_RUNTIME_CHOICES]);
	});

	test("never reaches the container env", () => {
		const env = resolveGameEnv(
			java,
			{ [JAVA_RUNTIME_VARIABLE]: "java17" },
			{ memoryMb: 2048 }
		);
		expect(env[JAVA_RUNTIME_VARIABLE]).toBeUndefined();
		expect(resolveGameEnv(java, {}, { memoryMb: 2048 })).toEqual(
			resolveGameEnv(
				java,
				{ [JAVA_RUNTIME_VARIABLE]: "java8" },
				{ memoryMb: 2048 }
			)
		);
	});

	test("CurseForge modpacks refuse Java 8 and 16", () => {
		expect(
			javaRuntimeIssue(java, {
				[JAVA_RUNTIME_VARIABLE]: "java8",
				TYPE: "AUTO_CURSEFORGE",
			})
		).toContain("Java 17 or newer");
		expect(
			javaRuntimeIssue(java, {
				[JAVA_RUNTIME_VARIABLE]: "java16",
				TYPE: "AUTO_CURSEFORGE",
			})
		).not.toBeNull();
		expect(
			javaRuntimeIssue(java, {
				[JAVA_RUNTIME_VARIABLE]: "java17",
				TYPE: "AUTO_CURSEFORGE",
			})
		).toBeNull();
		expect(
			javaRuntimeIssue(java, {
				[JAVA_RUNTIME_VARIABLE]: "java8",
				TYPE: "FORGE",
			})
		).toBeNull();
		expect(javaRuntimeIssue(java, { TYPE: "AUTO_CURSEFORGE" })).toBeNull();
	});
});

describe("Switch to Java N on a Wrong Java version crash", () => {
	const newer =
		'Exception in thread "main" java.lang.UnsupportedClassVersionError: net/minecraft/server/Main has been compiled by a more recent version of the Java Runtime (class file version 65.0), this version of the Java Runtime only recognizes class file versions up to 61.0';
	const tooNew =
		"java.lang.IllegalArgumentException: Unsupported class file major version 65";
	const castError =
		"java.lang.ClassCastException: class jdk.internal.loader.ClassLoaders$AppClassLoader cannot be cast to class java.net.URLClassLoader (jdk.internal.loader.ClassLoaders$AppClassLoader and java.net.URLClassLoader are in module java.base of loader 'bootstrap')";

	test("class file version 65 asks for Java 21", () => {
		expect(
			javaSwitchSuggestion([newer], {
				currentMajor: 17,
				type: "PAPER",
				version: "1.21.4",
			})?.id
		).toBe("java21");
	});

	test("class file version 69 asks for Java 25", () => {
		expect(
			javaSwitchSuggestion([newer.replace("65.0", "69.0")], {
				currentMajor: 21,
				type: "PAPER",
				version: "LATEST",
			})?.id
		).toBe("java25");
	});

	test("a Java too new for the loader asks for the version's Java", () => {
		expect(
			javaSwitchSuggestion([`\u001b[31m${tooNew}\u001b[0m`], {
				currentMajor: 21,
				type: "FORGE",
				version: "1.18.2",
			})?.id
		).toBe("java17");
		expect(
			javaSwitchSuggestion([tooNew], {
				currentMajor: 25,
				type: "FORGE",
				version: "LATEST",
			})
		).toBeNull();
	});

	test("the AppClassLoader cast error matches and asks for Java 8", () => {
		expect(matchCrashSignatures([castError], "minecraft-java")).toContain(
			JAVA_VERSION_SIGNATURE_ID
		);
		expect(
			javaSwitchSuggestion([castError], {
				currentMajor: 25,
				type: "FORGE",
				version: "1.12.2",
			})?.id
		).toBe("java8");
	});

	test("a named Java is rounded up to an offered one", () => {
		expect(
			javaSwitchSuggestion(["Mod example requires Java 11"], {
				currentMajor: 8,
				type: "FORGE",
				version: "1.16.5",
			})?.id
		).toBe("java16");
	});

	test("never suggests the Java already in use, nor for unrelated lines", () => {
		expect(
			javaSwitchSuggestion([newer], {
				currentMajor: 21,
				type: "PAPER",
				version: "1.21.4",
			})
		).toBeNull();
		expect(
			javaSwitchSuggestion(["[12:00:00] Starting minecraft server"], {
				currentMajor: 8,
				type: "PAPER",
				version: "1.21.4",
			})
		).toBeNull();
	});

	test("the advice names Java N and the DTO carries it", () => {
		const [match] = crashSignatureMatches([JAVA_VERSION_SIGNATURE_ID], {
			javaSwitch: JAVA_RUNTIMES.java17,
		});
		expect(match?.advice).toContain("Switch to Java 17");
		expect(match?.javaRuntime).toBe("java17");
		const parsed = CrashSignatureMatchDtoSchema.safeParse(match);
		expect(parsed.success).toBe(true);
		expect(parsed.data?.javaRuntime).toBe("java17");
		const [plain] = crashSignatureMatches([JAVA_VERSION_SIGNATURE_ID]);
		expect(plain?.javaRuntime).toBeUndefined();
		expect(plain?.advice).not.toContain("Switch to Java");
		const [other] = crashSignatureMatches(["out-of-memory"], {
			javaSwitch: JAVA_RUNTIMES.java17,
		});
		expect(other?.javaRuntime).toBeUndefined();
	});
});
