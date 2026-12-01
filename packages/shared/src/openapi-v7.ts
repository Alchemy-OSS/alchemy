import { CrashIncidentsResponseSchema } from "./crashes";
import { FileSearchQuerySchema, FsSearchResultSchema } from "./file-search";
import { type ApiRoute, route, SERVER_PATH as S } from "./openapi-route";
import {
	UnresponsiveSettingsDtoSchema,
	UnresponsiveSettingsInputSchema,
} from "./unresponsive";

/**
 * v7 routes of their own (P1 crash incidents, P7 file search, hung server
 * detection), appended to `API_ROUTES` in `./openapi`. Routes added in v7
 * that extend an existing area are listed with that area instead, with
 * `since: "v7"`: backup exclusions and backup space (`./openapi-backups`),
 * Source plugins and datapacks (`./openapi-mods`). The v7 contract test pins
 * this list; the route-mount parity test in apps/server covers every row
 * wherever it is listed.
 */
export const V7_ROUTES: readonly ApiRoute[] = [
	route({
		access: "console.read",
		auth: "user",
		method: "GET",
		path: `${S}/crashes`,
		response: CrashIncidentsResponseSchema,
		since: "v7",
		summary: "Recent crash incidents with matched causes",
		tag: "Console",
	}),
	route({
		access: "files.read",
		auth: "user",
		method: "GET",
		path: `${S}/files/search`,
		query: FileSearchQuerySchema,
		response: FsSearchResultSchema,
		since: "v7",
		summary: "Search files by name and content",
		tag: "Files",
	}),
	// Hung server detection (parity gap 11).
	route({
		access: "settings",
		auth: "user",
		method: "GET",
		path: `${S}/unresponsive`,
		response: UnresponsiveSettingsDtoSchema,
		since: "v7",
		summary: "What happens when the server stops answering",
		tag: "Servers",
	}),
	route({
		access: "settings",
		auth: "user",
		body: UnresponsiveSettingsInputSchema,
		method: "PUT",
		path: `${S}/unresponsive`,
		response: UnresponsiveSettingsDtoSchema,
		since: "v7",
		summary: "Set what happens when the server stops answering",
		tag: "Servers",
	}),
];
