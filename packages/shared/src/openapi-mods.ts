import { z } from "zod";

import {
	InstallModpackInputSchema,
	InstallModpackResponseSchema,
	ModpackPreflightSchema,
	ModpackSearchQuerySchema,
	ModpackSearchResponseSchema,
	ModpackVersionsResponseSchema,
} from "./modpacks";
import {
	InstalledModsResponseSchema,
	InstallModInputSchema,
	InstallModResponseSchema,
	ModSearchQuerySchema,
	ModSearchResponseSchema,
	ModVersionsResponseSchema,
	RemoveModInputSchema,
} from "./mods";
import { DATAPACK_ROUTES } from "./openapi-datapacks";
import { type ApiRoute, Ok, route, SERVER_PATH as S } from "./openapi-route";
import { SOURCE_MOD_ROUTES } from "./openapi-source-mods";

/**
 * Routes under the Mods tag, in table order: modpacks, mods and plugins
 * (Modrinth, Hangar, Spigot), Source engine plugins and Minecraft datapacks.
 */
export const MOD_ROUTES: readonly ApiRoute[] = [
	route({
		access: "mods",
		auth: "user",
		method: "GET",
		path: `${S}/modpacks/search`,
		query: ModpackSearchQuerySchema,
		response: ModpackSearchResponseSchema,
		since: "v4",
		summary: "Search modpacks",
		tag: "Mods",
	}),
	route({
		access: "mods",
		auth: "user",
		method: "GET",
		path: `${S}/modpacks/{source}/{packId}/versions`,
		response: ModpackVersionsResponseSchema,
		since: "v4",
		summary: "Modpack versions",
		tag: "Mods",
	}),
	route({
		access: "mods",
		auth: "user",
		body: InstallModpackInputSchema,
		method: "POST",
		path: `${S}/modpacks/preflight`,
		response: ModpackPreflightSchema,
		since: "v4",
		summary: "Check memory and disk for a modpack",
		tag: "Mods",
	}),
	route({
		access: ["mods", "power"],
		agent: { destructive: true },
		auth: "user",
		body: InstallModpackInputSchema,
		method: "POST",
		path: `${S}/modpacks/install`,
		response: InstallModpackResponseSchema,
		since: "v4",
		summary: "Install a modpack",
		tag: "Mods",
	}),
	route({
		access: "mods",
		auth: "user",
		method: "GET",
		path: `${S}/mods`,
		response: InstalledModsResponseSchema,
		since: "v2",
		summary: "Installed mods and plugins",
		tag: "Mods",
	}),
	route({
		access: "mods",
		auth: "user",
		method: "GET",
		path: `${S}/mods/search`,
		query: ModSearchQuerySchema,
		response: ModSearchResponseSchema,
		since: "v2",
		summary: "Search mods and plugins",
		tag: "Mods",
	}),
	route({
		access: "mods",
		auth: "user",
		method: "GET",
		path: `${S}/mods/projects/{projectId}/versions`,
		query: z.object({
			source: z.enum(["modrinth", "hangar", "spiget"]).default("modrinth"),
		}),
		response: ModVersionsResponseSchema,
		since: "v2",
		summary: "Mod versions",
		tag: "Mods",
	}),
	route({
		access: "mods",
		auth: "user",
		body: InstallModInputSchema,
		method: "POST",
		path: `${S}/mods/install`,
		response: InstallModResponseSchema,
		since: "v2",
		summary: "Install a mod or plugin",
		tag: "Mods",
	}),
	route({
		access: "mods",
		auth: "user",
		body: RemoveModInputSchema,
		method: "POST",
		path: `${S}/mods/remove`,
		response: Ok,
		since: "v2",
		summary: "Remove a mod or plugin",
		tag: "Mods",
	}),
	...SOURCE_MOD_ROUTES,
	...DATAPACK_ROUTES,
];
