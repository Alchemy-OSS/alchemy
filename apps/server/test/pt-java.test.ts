import { describe, expect, test } from "bun:test";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import { validateVariables } from "@alchemy/db/variables";
import { CreateServerInputSchema } from "@alchemy/shared/api";
import { GAMES } from "@alchemy/shared/games";
import {
	JAVA_RUNTIME_VARIABLE,
	JAVA_RUNTIMES,
	javaRuntimeIssue,
} from "@alchemy/shared/java-runtime";
import { modpackVariables } from "@alchemy/shared/modpacks";
import {
	accessFor,
	type Permission,
	type ServerAccess,
} from "@alchemy/shared/permissions";
import {
	isLocationOpen,
	LOCATIONS,
	type LocationId,
	PLAN_LIST,
	planAvailableIn,
	planSupportsGame,
} from "@alchemy/shared/plans";

import { ApiHttpError } from "../src/lib/errors";
import { buildRuntimeConfig } from "../src/lib/runtime-config";
import {
	assertCanUpdate,
	assertJavaRuntimeUsable,
	onlyRuntimeVariablesChanged,
	planServerUpdate,
	resolveCreateInput,
} from "../src/routes/servers";
import { effectiveVariables } from "../src/services/mods";
import type { AppDeps } from "../src/types";

const java = GAMES["minecraft-java"];
const member = (...granted: Permission[]): ServerAccess =>
	accessFor("member", granted);

function server(variables: Record<string, string>) {
	return {
		desiredState: "running" as const,
		gameId: "minecraft-java" as const,
		localPort: null,
		planId: "ember" as const,
		variables: new Map(Object.entries(variables)),
	};
}

describe("pt-java runtime config image", () => {
	const secret = { secret: "s".repeat(32) };

	test("servers without a choice and without an exact version keep the catalog image", () => {
		const config = buildRuntimeConfig(server({}), secret);
		expect(config.image).toBe(java.image);
		expect(config.env[JAVA_RUNTIME_VARIABLE]).toBeUndefined();
	});

	test("Automatic runs the Java the version needs", () => {
		expect(
			buildRuntimeConfig(server({ TYPE: "FORGE", VERSION: "1.12.2" }), secret)
				.image
		).toBe(JAVA_RUNTIMES.java8.image);
		expect(
			buildRuntimeConfig(server({ TYPE: "FABRIC", VERSION: "1.20.1" }), secret)
				.image
		).toBe(JAVA_RUNTIMES.java17.image);
	});

	test("a manual choice picks its image and stays out of the env", () => {
		const config = buildRuntimeConfig(
			server({ [JAVA_RUNTIME_VARIABLE]: "java21", VERSION: "1.12.2" }),
			secret
		);
		expect(config.image).toBe(JAVA_RUNTIMES.java21.image);
		expect(config.env[JAVA_RUNTIME_VARIABLE]).toBeUndefined();
	});

	test("servers that never set the choice and resolve to the catalog keep the same image and env (review finding 4)", () => {
		// The agent's config hash covers image and env; runtime-config.ts
		// changed only the image field, so the same image means the same hash.
		const cases: Record<string, string>[] = [
			{ TYPE: "PAPER", VERSION: "26.1" },
			{ TYPE: "FABRIC", VERSION: "26.3" },
			{ TYPE: "PAPER", VERSION: "27.1" },
			{ TYPE: "PAPER", VERSION: "latest" },
			{
				MODRINTH_MODPACK: "cobblemon-fabric",
				TYPE: "MODRINTH",
				VERSION: "1.20.1",
			},
		];
		for (const variables of cases) {
			const config = buildRuntimeConfig(server(variables), secret);
			expect(config.image).toBe(java.image);
			expect(config.env[JAVA_RUNTIME_VARIABLE]).toBeUndefined();
			expect(config).toEqual(
				buildRuntimeConfig(
					server({ ...variables, [JAVA_RUNTIME_VARIABLE]: "" }),
					secret
				)
			);
		}
	});

	test("other games are unchanged", () => {
		const config = buildRuntimeConfig(
			{
				...server({}),
				gameId: "minecraft-bedrock" as const,
				planId: "spark" as const,
			},
			secret
		);
		expect(config.image).toBe(GAMES["minecraft-bedrock"].image);
	});
});

describe("pt-java update route rules", () => {
	test("the settings permission controls the Java choice", () => {
		const input = { variables: { [JAVA_RUNTIME_VARIABLE]: "java17" } };
		expect(() =>
			assertCanUpdate(member("settings"), java, input)
		).not.toThrow();
		expect(() => assertCanUpdate(member("mods"), java, input)).toThrow(
			ApiHttpError
		);
		expect(() =>
			assertCanUpdate(member("mods"), java, {
				variables: {
					[JAVA_RUNTIME_VARIABLE]: "java8",
					MODRINTH_MODPACK: "cobblemon-fabric",
				},
			})
		).toThrow(ApiHttpError);
	});

	test("only a Java change skips the restart", () => {
		expect(
			onlyRuntimeVariablesChanged(
				java,
				{ VERSION: "1.20.1" },
				{ [JAVA_RUNTIME_VARIABLE]: "java17", VERSION: "1.20.1" }
			)
		).toBe(true);
		expect(
			onlyRuntimeVariablesChanged(
				java,
				{ [JAVA_RUNTIME_VARIABLE]: "java17" },
				{}
			)
		).toBe(true);
		expect(
			onlyRuntimeVariablesChanged(
				java,
				{ VERSION: "1.20.1" },
				{ [JAVA_RUNTIME_VARIABLE]: "java17", VERSION: "1.21.4" }
			)
		).toBe(false);
		expect(
			onlyRuntimeVariablesChanged(GAMES.cs2, {}, { CS2_SERVERNAME: "x" })
		).toBe(false);
	});

	test("the enum refuses anything but the six choices", () => {
		for (const value of [
			"java99",
			"JAVA17",
			"Java17",
			" java17",
			"java17 ",
			"__proto__",
			"constructor",
			"AUTO",
		]) {
			expect(
				validateVariables(java, { [JAVA_RUNTIME_VARIABLE]: value })
			).toHaveLength(1);
		}
		for (const value of [
			"auto",
			"java8",
			"java16",
			"java17",
			"java21",
			"java25",
			"",
		]) {
			expect(
				validateVariables(java, { [JAVA_RUNTIME_VARIABLE]: value })
			).toEqual([]);
		}
		// Other games have no such variable.
		expect(
			validateVariables(GAMES.cs2, { [JAVA_RUNTIME_VARIABLE]: "java17" })
		).toHaveLength(1);
	});

	test("assertJavaRuntimeUsable refuses CurseForge on Java 8 or 16 only when TYPE or the choice is sent", () => {
		const merged = {
			[JAVA_RUNTIME_VARIABLE]: "java8",
			TYPE: "AUTO_CURSEFORGE",
		};
		expect(() =>
			assertJavaRuntimeUsable(java, { TYPE: "AUTO_CURSEFORGE" }, merged)
		).toThrow(ApiHttpError);
		expect(() =>
			assertJavaRuntimeUsable(
				java,
				{ [JAVA_RUNTIME_VARIABLE]: "java16" },
				{
					...merged,
					[JAVA_RUNTIME_VARIABLE]: "java16",
				}
			)
		).toThrow("Java 17 or newer");
		// An unrelated edit is never blocked by it.
		expect(() =>
			assertJavaRuntimeUsable(java, { MOTD: "hi" }, merged)
		).not.toThrow();
		expect(() =>
			assertJavaRuntimeUsable(
				java,
				{ TYPE: "AUTO_CURSEFORGE" },
				{
					...merged,
					[JAVA_RUNTIME_VARIABLE]: "java17",
				}
			)
		).not.toThrow();
	});
});

/** A stored server for planServerUpdate (no database). */
function storedServer(variables: Record<string, string>): GameServerDoc {
	return {
		...server(variables),
		autoWake: { enabled: false },
		name: "Test server",
		trial: null,
	} as unknown as GameServerDoc;
}

describe("pt-java update planning (PATCH)", () => {
	test("400 when TYPE moves a Java 8 server to a CurseForge pack", () => {
		const stored = storedServer({ [JAVA_RUNTIME_VARIABLE]: "java8" });
		let error: unknown;
		try {
			planServerUpdate(
				stored,
				java,
				{ variables: { CF_SLUG: "all-the-mods", TYPE: "AUTO_CURSEFORGE" } },
				false
			);
		} catch (caught) {
			error = caught;
		}
		expect(error).toBeInstanceOf(ApiHttpError);
		expect((error as ApiHttpError).status).toBe(400);
		expect((error as ApiHttpError).message).toContain("Java 17 or newer");
	});

	test("400 when the choice moves a CurseForge server to Java 16", () => {
		const stored = storedServer({ TYPE: "AUTO_CURSEFORGE" });
		expect(() =>
			planServerUpdate(
				stored,
				java,
				{ variables: { [JAVA_RUNTIME_VARIABLE]: "java16" } },
				false
			)
		).toThrow(ApiHttpError);
	});

	test("unrelated edits on such a server still save; a Java-only change does not restart", () => {
		// Stored before the rule existed: CurseForge on Java 8.
		const stored = storedServer({
			[JAVA_RUNTIME_VARIABLE]: "java8",
			TYPE: "AUTO_CURSEFORGE",
		});
		const motd = planServerUpdate(
			stored,
			java,
			{ name: "Renamed", variables: { MOTD: "hello" } },
			false
		);
		expect(motd.variablesChanged).toBe(true);
		expect(motd.runtimeOnly).toBe(false);
		const javaOnly = planServerUpdate(
			storedServer({ VERSION: "1.20.1" }),
			java,
			{ variables: { [JAVA_RUNTIME_VARIABLE]: "java17" } },
			false
		);
		expect(javaOnly.variablesChanged).toBe(true);
		expect(javaOnly.runtimeOnly).toBe(true);
		expect(javaOnly.changes).toEqual(["startup variables"]);
	});
});

describe("pt-java create and modpack install (review finding 2)", () => {
	const locations = Object.keys(LOCATIONS) as LocationId[];
	const plan = PLAN_LIST.find(
		(entry) =>
			entry.sellable &&
			planSupportsGame(entry, java) &&
			locations.some(
				(open) => isLocationOpen(open) && planAvailableIn(entry, open)
			)
	);
	const location = locations.find(
		(entry) =>
			isLocationOpen(entry) &&
			plan !== undefined &&
			planAvailableIn(plan, entry)
	);
	const billing = { enabled: false } as unknown as AppDeps["billing"];
	const config = {} as AppDeps["config"];
	const create = (variables: Record<string, string>) =>
		resolveCreateInput(
			CreateServerInputSchema.parse({
				acceptEula: true,
				gameId: "minecraft-java",
				location,
				name: "Test server",
				planId: plan?.id,
				variables,
			}),
			billing,
			config
		);

	test("create refuses a CurseForge pack on Java 8", () => {
		expect(plan).toBeDefined();
		expect(() =>
			create({ [JAVA_RUNTIME_VARIABLE]: "java8", TYPE: "AUTO_CURSEFORGE" })
		).toThrow("Java 17 or newer");
		expect(() =>
			create({ [JAVA_RUNTIME_VARIABLE]: "java16", TYPE: "AUTO_CURSEFORGE" })
		).toThrow(ApiHttpError);
		expect(
			create({ [JAVA_RUNTIME_VARIABLE]: "java17", TYPE: "AUTO_CURSEFORGE" })
				.game.id
		).toBe("minecraft-java");
		expect(
			create({ [JAVA_RUNTIME_VARIABLE]: "java8", TYPE: "FORGE" }).game.id
		).toBe("minecraft-java");
	});

	// The install route checks the same map before the backup:
	// javaRuntimeIssue(GAMES["minecraft-java"], { ...effectiveVariables(server), ...modpackVariables(input) }).
	const installIssue = (
		variables: Record<string, string>,
		source: "curseforge" | "ftb" | "modrinth"
	) =>
		javaRuntimeIssue(java, {
			...effectiveVariables(storedServer(variables)),
			...modpackVariables({ packId: "pack", source, versionId: null }),
		});

	test("a CurseForge pack install on Java 8 is refused", () => {
		expect(
			installIssue({ [JAVA_RUNTIME_VARIABLE]: "java8" }, "curseforge")
		).toContain("Java 17 or newer");
		expect(
			installIssue({ [JAVA_RUNTIME_VARIABLE]: "java16" }, "curseforge")
		).not.toBeNull();
		expect(installIssue({}, "curseforge")).toBeNull();
		expect(
			installIssue({ [JAVA_RUNTIME_VARIABLE]: "java17" }, "curseforge")
		).toBeNull();
		// Modrinth and FTB packs are not refused.
		expect(
			installIssue({ [JAVA_RUNTIME_VARIABLE]: "java8" }, "modrinth")
		).toBeNull();
		expect(
			installIssue({ [JAVA_RUNTIME_VARIABLE]: "java8" }, "ftb")
		).toBeNull();
		// Moving off CurseForge to Modrinth on Java 8 is allowed.
		expect(
			installIssue(
				{ [JAVA_RUNTIME_VARIABLE]: "java8", TYPE: "AUTO_CURSEFORGE" },
				"modrinth"
			)
		).toBeNull();
	});
});
