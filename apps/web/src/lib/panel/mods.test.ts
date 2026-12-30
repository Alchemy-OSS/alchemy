import { describe, expect, test } from "bun:test";
import type { InstalledMod, RequiredProject } from "@alchemy/shared/mods";

import { missingProjects, uploadedJarOf } from "./mods";

function jar(fileName: string, projectId: string, installed = false) {
	const ref = {
		projectId,
		title: projectId,
		versionId: "V1",
		versionNumber: "1",
	};
	return {
		disabled: false,
		fileName,
		modifiedAt: 0,
		modrinth: ref,
		path: `mods/${fileName}`,
		sizeBytes: 1,
		source: installed ? { kind: "modrinth", ...ref } : null,
	} satisfies InstalledMod;
}

const need = (projectId: string): RequiredProject => ({
	dependencyType: "required",
	projectId,
	title: projectId,
	versionId: null,
});

describe("mods panel helpers", () => {
	test("an uploaded jar of the project is the one to replace", () => {
		const uploaded = jar("old mod.jar", "MOD");
		expect(uploadedJarOf([uploaded], { projectId: "MOD" })).toBe("old mod.jar");
		expect(uploadedJarOf([uploaded], { projectId: "OTHER" })).toBeUndefined();
		expect(
			uploadedJarOf([uploaded], { projectId: "MOD", source: "spiget" })
		).toBeUndefined();
	});

	test("the server replaces its own jars, and two jars are left alone", () => {
		expect(
			uploadedJarOf([jar("a.jar", "MOD", true)], { projectId: "MOD" })
		).toBeUndefined();
		expect(
			uploadedJarOf([jar("a.jar", "MOD"), jar("a-chat.jar", "MOD")], {
				projectId: "MOD",
			})
		).toBeUndefined();
	});

	test("missing projects: not on the server, each once", () => {
		expect(
			missingProjects(
				[need("API"), need("LIB"), need("LIB")],
				[jar("api.jar", "API")]
			)
		).toEqual([need("LIB")]);
	});
});
