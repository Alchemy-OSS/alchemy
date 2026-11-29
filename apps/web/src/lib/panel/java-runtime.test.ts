import { describe, expect, test } from "bun:test";
import { GAMES } from "@alchemy/shared/games";

import {
	automaticLabel,
	incidentJavaSwitch,
	javaChoiceFromQuery,
	javaRuntimeOptions,
	javaSwitchHref,
	searchWithoutJavaQuery,
	withoutJavaCardVariables,
} from "./java-runtime";

const java = GAMES["minecraft-java"];
const NEWER =
	'Exception in thread "main" java.lang.UnsupportedClassVersionError: net/minecraft/server/Main has been compiled by a more recent version of the Java Runtime (class file version 65.0), this version of the Java Runtime only recognizes class file versions up to 61.0';

function incident(lines: string[], javaRuntime?: "java8" | "java17") {
	return {
		consoleTail: lines,
		crashReport: null,
		signatures: [
			{ id: "java-version", ...(javaRuntime ? { javaRuntime } : {}) },
		],
	};
}

describe("Java card", () => {
	test("Automatic says which Java it picks", () => {
		expect(automaticLabel(java, { TYPE: "FORGE", VERSION: "1.20.1" })).toBe(
			"Automatic (Java 17 for 1.20.1)"
		);
		expect(automaticLabel(java, {})).toBe(
			"Automatic (Java 25 for the latest Minecraft)"
		);
		expect(automaticLabel(java, { TYPE: "AUTO_CURSEFORGE" })).toBe(
			"Automatic (Java 25, the modpack picks its own version)"
		);
		// The stored manual choice does not change what Automatic would pick.
		expect(
			automaticLabel(java, { JAVA_RUNTIME: "java8", VERSION: "1.21.4" })
		).toBe("Automatic (Java 21 for 1.21.4)");
	});

	test("Java 8 and 16 are disabled for CurseForge modpacks only", () => {
		const curseforge = javaRuntimeOptions(java, { TYPE: "AUTO_CURSEFORGE" });
		expect(
			curseforge
				.filter((option) => option.disabledReason !== null)
				.map((option) => option.value)
		).toEqual(["java8", "java16"]);
		expect(
			javaRuntimeOptions(java, { TYPE: "FORGE" }).every(
				(option) => option.disabledReason === null
			)
		).toBe(true);
		expect(curseforge.map((option) => option.value)).toEqual([
			"auto",
			"java8",
			"java16",
			"java17",
			"java21",
			"java25",
		]);
	});

	test("Automatic names the version when it keeps the catalog image for it (review finding 4)", () => {
		expect(automaticLabel(java, { TYPE: "PAPER", VERSION: "26.1" })).toBe(
			"Automatic (Java 25 for 26.1)"
		);
		expect(automaticLabel(java, { TYPE: "PAPER", VERSION: "27.1" })).toBe(
			"Automatic (Java 25)"
		);
		expect(automaticLabel(java, { TYPE: "MODRINTH", VERSION: "1.20.1" })).toBe(
			"Automatic (Java 25, the modpack picks its own version)"
		);
	});

	test("the crash link query is validated", () => {
		expect(javaChoiceFromQuery("java17")).toBe("java17");
		expect(javaChoiceFromQuery("auto")).toBe("auto");
		expect(javaChoiceFromQuery("java99")).toBeNull();
		expect(javaChoiceFromQuery(null)).toBeNull();
	});

	test("the query is dropped after a save, other parameters stay (review finding 9)", () => {
		expect(searchWithoutJavaQuery("java=java21")).toBe("");
		expect(searchWithoutJavaQuery("tab=a&java=java21&b=2")).toBe("?tab=a&b=2");
		expect(searchWithoutJavaQuery("")).toBe("");
	});
});

describe("deploy wizard and game page (review finding 6)", () => {
	test("leave the Java card's variables out", () => {
		const keys = withoutJavaCardVariables(java.variables).map((v) => v.key);
		expect(keys).not.toContain("JAVA_RUNTIME");
		expect(keys).toHaveLength(java.variables.length - 1);
		expect(withoutJavaCardVariables(GAMES.cs2.variables)).toEqual(
			GAMES.cs2.variables
		);
	});
});

describe("Switch to Java N link", () => {
	test("reads the console lines when the API sends no answer", () => {
		const runtime = incidentJavaSwitch(
			java,
			{ JAVA_RUNTIME: "java17", VERSION: "1.21.4" },
			incident([NEWER])
		);
		expect(runtime?.id).toBe("java21");
		expect(javaSwitchHref("/servers/abc", runtime ?? never())).toBe(
			"/servers/abc/settings?java=java21#java"
		);
	});

	test("prefers the API's answer", () => {
		expect(incidentJavaSwitch(java, {}, incident([], "java8"))?.id).toBe(
			"java8"
		);
	});

	test("no link to a choice the card greys out (review finding 7)", () => {
		const cast =
			"java.lang.ClassCastException: class jdk.internal.loader.ClassLoaders$AppClassLoader cannot be cast to class java.net.URLClassLoader";
		const curseforge = { CF_SLUG: "old-pack", TYPE: "AUTO_CURSEFORGE" };
		expect(incidentJavaSwitch(java, curseforge, incident([cast]))).toBeNull();
		// The API's answer is checked the same way.
		expect(
			incidentJavaSwitch(java, curseforge, incident([], "java8"))
		).toBeNull();
		// Without CurseForge the same crash links to Java 8.
		expect(
			incidentJavaSwitch(
				java,
				{ TYPE: "FORGE", VERSION: "1.20.1" },
				incident([cast])
			)?.id
		).toBe("java8");
	});

	test("no link to a Java lower than a minimum the server already meets (review finding 8)", () => {
		expect(
			incidentJavaSwitch(
				java,
				{ JAVA_RUNTIME: "java25", VERSION: "1.20.4" },
				incident(["Plugin example requires Java 17"])
			)
		).toBeNull();
	});

	test("nothing for other causes or other games", () => {
		expect(
			incidentJavaSwitch(
				java,
				{},
				{
					consoleTail: [NEWER],
					crashReport: null,
					signatures: [{ id: "out-of-memory" }],
				}
			)
		).toBeNull();
		expect(
			incidentJavaSwitch(GAMES["minecraft-bedrock"], {}, incident([NEWER]))
		).toBeNull();
	});
});

function never(): never {
	throw new Error("expected a runtime");
}
