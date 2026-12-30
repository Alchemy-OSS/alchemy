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

describe("plugin names", () => {
	const target = modTargetFor("minecraft-java", {
		TYPE: "PAPER",
		VERSION: "1.21.4",
	});
	const HANGAR_VERSIONS = {
		result: [
			{
				downloads: {
					PAPER: {
						downloadUrl: "https://hangarcdn.papermc.io/plugins/via.jar",
						fileInfo: { name: "via.jar", sizeBytes: 10 },
					},
				},
				name: "5.0",
			},
		],
	};
	const RESOURCE = { file: { size: 1, sizeUnit: "KB" }, id: 1234 };

	/** Install plan titles, with the project lookup of Hangar on or off. */
	const titleOf = async (
		source: "hangar" | "spiget",
		projectId: string,
		projectStatus = 200
	) => {
		if (!target) {
			throw new Error("Paper has a plugin target");
		}
		const answer = (path: string): Response => {
			if (path.endsWith("/versions")) {
				return Response.json(source === "hangar" ? HANGAR_VERSIONS : []);
			}
			if (path.endsWith("/download")) {
				return Response.redirect("https://cdn.spiget.org/file/1234.jar", 302);
			}
			return Response.json(
				{ ...RESOURCE, name: "Via Version: all clients" },
				{ status: projectStatus }
			);
		};
		const plugins = new PluginSources({
			fetch: ((input: string | URL) =>
				Promise.resolve(
					answer(new URL(String(input)).pathname)
				)) as unknown as typeof fetch,
			userAgent: "test",
		});
		const plan = await plugins.planInstall(source, target, { projectId });
		return plan.projectTitle;
	};

	test("an install is recorded under the plugin's name", async () => {
		expect(await titleOf("spiget", "1234")).toBe("Via Version: all clients");
		expect(await titleOf("hangar", "Via/ViaVersion")).toBe(
			"Via Version: all clients"
		);
	});

	test("a name that cannot be looked up does not stop the install", async () => {
		expect(await titleOf("hangar", "Via/ViaVersion", 500)).toBe("ViaVersion");
	});
});
