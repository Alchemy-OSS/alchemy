/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { GAMES } from "@alchemy/shared/games";

import { serverTypeName } from "./versions";

describe("server type names", () => {
	test("are written as their makers write them", () => {
		expect(serverTypeName("NEOFORGE")).toBe("NeoForge");
		expect(serverTypeName("AUTO_CURSEFORGE")).toBe("CurseForge");
		expect(serverTypeName("FTBA")).toBe("FTB");
	});

	test("exist for every type a Minecraft server can be set to", () => {
		const types = GAMES["minecraft-java"].variables.find(
			(variable) => variable.key === "TYPE"
		)?.options;
		expect(types?.length).toBeGreaterThan(0);
		expect(types?.filter((type) => serverTypeName(type) === null)).toEqual([]);
	});

	test("other setting values have none", () => {
		expect(serverTypeName("PEACEFUL")).toBeNull();
	});
});
