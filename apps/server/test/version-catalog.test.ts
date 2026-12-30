import { expect, test } from "bun:test";

import { VersionCatalog } from "../src/services/versions";

/** Purpur's newest version is the last one it lists, as in the game image. */
test("the latest Purpur version is the last listed one", async () => {
	const answer = {
		metadata: { current: "1.21.10" },
		project: "purpur",
		versions: ["1.21.10", "1.21.11"],
	};
	const catalog = new VersionCatalog({
		fetch: (() => Promise.resolve(Response.json(answer))) as never,
	});
	const list = await catalog.list("PURPUR", false);
	expect(list.latest).toBe("1.21.11");
	expect(list.versions[0]?.version).toBe("1.21.11");
});
