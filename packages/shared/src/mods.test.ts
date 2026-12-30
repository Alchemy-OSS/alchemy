import { describe, expect, test } from "bun:test";

import {
	InstallModInputSchema,
	RemoveModInputSchema,
	safeJarFileName,
} from "./mods";

describe("jar names", () => {
	test("every listed jar can be removed, a path or another file cannot", () => {
		const accepts = (fileName: string) =>
			RemoveModInputSchema.safeParse({ fileName }).success;
		expect(accepts("worldedit-7.4.jar")).toBe(true);
		expect(accepts("My Plugin (1.2).jar")).toBe(true);
		expect(accepts("[1.21] Café.jar.disabled")).toBe(true);
		expect(accepts("../server.jar")).toBe(false);
		expect(accepts("a\\b.jar")).toBe(false);
		expect(accepts("a\u0000.jar")).toBe(false);
		expect(accepts("a\n.jar")).toBe(false);
		expect(accepts("config.yml")).toBe(false);
		expect(accepts(".jar")).toBe(false);
	});

	test("a download gets a safe version of its name", () => {
		expect(safeJarFileName("worldedit-7.4+b1.jar")).toBe(
			"worldedit-7.4+b1.jar"
		);
		expect(safeJarFileName("My Plugin (1.2).jar")).toBe("My_Plugin_1.2_.jar");
		expect(safeJarFileName("../../evil.JAR")).toBe("_.._evil.jar");
		expect(safeJarFileName(".jar")).toBe("plugin.jar");
		expect(safeJarFileName("pack.zip")).toBeNull();
		expect(safeJarFileName(`${"a".repeat(400)}.jar`)?.length).toBe(204);
	});

	test("replaces takes a jar name, never a path", () => {
		const accepts = (replaces: string) =>
			InstallModInputSchema.safeParse({ projectId: "P1", replaces }).success;
		expect(accepts("Old Mod.jar.disabled")).toBe(true);
		expect(accepts("../../world/level.dat")).toBe(false);
	});
});
