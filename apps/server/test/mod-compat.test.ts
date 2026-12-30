import { afterEach, expect, spyOn, test } from "bun:test";
import { InstalledModRecord } from "@alchemy/db/models/installed-mod.model";
import type { ModVersion } from "@alchemy/shared/mods";

import { incompatibleModsFor } from "../src/services/mod-compat";

/** The check of the installed mods after a Minecraft version change. */

const SERVER_ID = "64b000000000000000000001";
const RECORDS = ["A", "B", "C", "D"].map((id) => ({
	path: `mods/${id}.jar`,
	title: `Mod ${id}`,
	versionId: id,
}));

function stubRecords() {
	const chain = {
		exec: () => Promise.resolve(RECORDS),
		lean: () => chain,
		limit: () => chain,
	};
	return spyOn(InstalledModRecord, "find").mockImplementation(
		(() => chain) as never
	);
}

let records: ReturnType<typeof stubRecords> | null = null;

afterEach(() => {
	records?.mockRestore();
	records = null;
});

test("all mods are looked up at once and warned about in order", async () => {
	records = stubRecords();
	let asked = 0;
	const everyone = Promise.withResolvers<void>();
	// Answers only when every mod was asked for: a check that waits for one
	// answer before it asks the next one never ends.
	const version = async (id: string) => {
		asked += 1;
		if (asked === RECORDS.length) {
			everyone.resolve();
		}
		await everyone.promise;
		if (id === "C") {
			throw new Error("unknown version");
		}
		return { gameVersions: [id === "B" ? "26.4" : "1.21.4"] } as ModVersion;
	};
	expect(await incompatibleModsFor({ version }, SERVER_ID, "26.4")).toEqual([
		{ fileName: "A.jar", title: "Mod A" },
		{ fileName: "D.jar", title: "Mod D" },
	]);
});
