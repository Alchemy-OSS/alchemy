import {
	DatapackSearchQuerySchema,
	DatapackSearchResponseSchema,
	InstallDatapackInputSchema,
	InstallDatapackResponseSchema,
	InstalledDatapacksResponseSchema,
	RemoveDatapackInputSchema,
	RemoveDatapackResponseSchema,
} from "./datapacks";
import { ModVersionsResponseSchema } from "./mods";
import type { ApiRoute } from "./openapi";

const S = "/api/servers/{id}";

/** Parity gap 21: Modrinth datapacks (Minecraft Java), listed with the mods routes. */
export const DATAPACK_ROUTES: readonly ApiRoute[] = [
	{
		access: "mods",
		auth: "user",
		method: "GET",
		path: `${S}/datapacks`,
		response: InstalledDatapacksResponseSchema,
		since: "v7",
		summary: "Installed datapacks of the active world",
		tag: "Mods",
	},
	{
		access: "mods",
		auth: "user",
		method: "GET",
		path: `${S}/datapacks/search`,
		query: DatapackSearchQuerySchema,
		response: DatapackSearchResponseSchema,
		since: "v7",
		summary: "Search datapacks",
		tag: "Mods",
	},
	{
		access: "mods",
		auth: "user",
		method: "GET",
		path: `${S}/datapacks/projects/{projectId}/versions`,
		response: ModVersionsResponseSchema,
		since: "v7",
		summary: "Datapack versions for the server's Minecraft version",
		tag: "Mods",
	},
	{
		access: "mods",
		auth: "user",
		body: InstallDatapackInputSchema,
		method: "POST",
		path: `${S}/datapacks/install`,
		response: InstallDatapackResponseSchema,
		since: "v7",
		summary: "Install or update a datapack",
		tag: "Mods",
	},
	{
		access: "mods",
		auth: "user",
		body: RemoveDatapackInputSchema,
		method: "POST",
		path: `${S}/datapacks/remove`,
		response: RemoveDatapackResponseSchema,
		since: "v7",
		summary: "Remove a datapack",
		tag: "Mods",
	},
];
