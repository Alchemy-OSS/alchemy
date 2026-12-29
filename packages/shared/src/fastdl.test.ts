import { describe, expect, test } from "bun:test";

import { FASTDL_GAME_IDS, fastDlGame } from "./fastdl";
import { getGame } from "./games";
import { API_ROUTES } from "./openapi";
import { PUBLISHED_API_ROUTES } from "./openapi-published";
import { FASTDL_STATUS, isReleased } from "./release";

const FASTDL_PATH = /\/fastdl(?:\/|$)/;

describe("fastdl contract", () => {
	test("every game keeps its server.cfg in the folder that is published from", () => {
		expect(FASTDL_GAME_IDS.length).toBeGreaterThan(0);
		for (const id of FASTDL_GAME_IDS) {
			const folder = fastDlGame(id)?.folder;
			const files = getGame(id)?.configFiles ?? [];
			expect(files.map((file) => file.path)).toContain(
				`${folder}/cfg/server.cfg`
			);
		}
	});

	test("other games have none, whatever the name", () => {
		for (const id of ["cs2", "minecraft-java", "", "constructor"]) {
			expect(fastDlGame(id)).toBeNull();
		}
	});

	test("it is planned, so no published route names it", () => {
		expect(FASTDL_STATUS).toBe("planned");
		expect(isReleased("fastdl")).toBe(false);
		const routes = API_ROUTES.filter((route) => FASTDL_PATH.test(route.path));
		expect(routes.map((route) => route.release)).toEqual([
			"fastdl",
			"fastdl",
			"fastdl",
		]);
		expect(
			PUBLISHED_API_ROUTES.some((route) => FASTDL_PATH.test(route.path))
		).toBe(false);
	});
});
