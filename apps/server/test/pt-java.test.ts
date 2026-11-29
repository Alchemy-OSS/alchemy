import { describe, expect, test } from "bun:test";
import { GAMES } from "@alchemy/shared/games";
import {
	JAVA_RUNTIME_VARIABLE,
	JAVA_RUNTIMES,
} from "@alchemy/shared/java-runtime";
import {
	accessFor,
	type Permission,
	type ServerAccess,
} from "@alchemy/shared/permissions";

import { ApiHttpError } from "../src/lib/errors";
import { buildRuntimeConfig } from "../src/lib/runtime-config";
import {
	assertCanUpdate,
	onlyRuntimeVariablesChanged,
} from "../src/routes/servers";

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
});
