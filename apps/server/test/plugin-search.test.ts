import { describe, expect, test } from "bun:test";
import { modTargetFor } from "@alchemy/shared/mods";

import { ModpackService } from "../src/services/modpacks";
import { PluginSources } from "../src/services/plugin-sources";

/** Searches of the smaller sources: FTB without words, Spiget without matches. */

const pack = (id: number) => ({ id, name: `Pack ${id}`, versions: [] });

/** The part of FTB's API the search uses: 400 for an empty term, at least 15 ids. */
function ftb(ids: number[]) {
	const paths: string[] = [];
	const fetchImpl = ((input: string | URL) => {
		const url = new URL(String(input));
		const path = url.pathname.replace("/v1/modpacks/public", "");
		const [, , kind, detail, count] = path.split("/");
		if (kind === "search" || kind === "popular") {
			paths.push(path);
			if (kind === "search" && !url.searchParams.get("term")) {
				return Promise.resolve(new Response("{}", { status: 400 }));
			}
			const limit = Number(kind === "search" ? detail : count);
			return Promise.resolve(Response.json({ packs: ids.slice(0, limit) }));
		}
		return Promise.resolve(Response.json(pack(Number(kind))));
	}) as typeof fetch;
	return {
		paths,
		service: new ModpackService({
			curseforgeApiKey: null,
			fetch: fetchImpl,
			userAgent: "test",
		}),
	};
}

const PACKS = Array.from({ length: 30 }, (_, index) => index + 1);

describe("FTB search", () => {
	test("without words: the most installed packs", async () => {
		const { paths, service } = ftb(PACKS);
		const result = await service.search({ limit: 12, source: "ftb" });
		expect(result.hits.map((hit) => hit.packId)).toEqual(
			PACKS.slice(0, 12).map(String)
		);
		expect(paths).toEqual(["/modpack/popular/installs/100"]);
	});

	test("the total is every match, so there is a next page", async () => {
		const { service } = ftb(PACKS);
		const first = await service.search({
			limit: 12,
			query: "sky",
			source: "ftb",
		});
		expect(first.totalHits).toBe(30);
		const last = await service.search({
			limit: 12,
			offset: 24,
			query: "sky",
			source: "ftb",
		});
		expect(last.hits.map((hit) => hit.packId)).toEqual(
			PACKS.slice(24).map(String)
		);
	});
});

describe("Spigot search", () => {
	const target = modTargetFor("minecraft-java", {
		TYPE: "PAPER",
		VERSION: "1.21.4",
	});
	const search = (status: number) => {
		if (!target) {
			throw new Error("Paper has a plugin target");
		}
		const plugins = new PluginSources({
			fetch: (() =>
				Promise.resolve(
					new Response("[]", { status })
				)) as unknown as typeof fetch,
			userAgent: "test",
		});
		return plugins.search("spiget", target, { query: "nothing like this" });
	};

	test("404 means no matches", async () => {
		expect(await search(404)).toMatchObject({ hits: [], totalHits: 0 });
	});

	test("another error is still an error", async () => {
		await expect(search(500)).rejects.toThrow();
	});
});
