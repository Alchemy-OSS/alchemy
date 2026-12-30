import type { ApiRoute } from "./openapi";
import { CUSTOM_IMAGE_ROUTES } from "./openapi-custom-image";
import { FASTDL_ROUTES } from "./openapi-fastdl";
import { WAKE_LINK_ROUTES } from "./openapi-wake-link";
import {
	SteamUpdateNowResponseSchema,
	SteamUpdatesDtoSchema,
	UpdateSteamSettingsInputSchema,
} from "./steam-updates";

const S = "/api/servers/{id}";

/**
 * Parity gap 23: Steam game update routes, appended to `API_ROUTES` (with the
 * gated ones of custom server images, the other source of a game, and of
 * FastDL, how players get a Source game's own files). Games
 * without Steam update controls answer 409 steam_updates_unsupported.
 */
export const STEAM_UPDATE_ROUTES: readonly ApiRoute[] = [
	{
		access: "settings",
		auth: "user",
		method: "GET",
		path: `${S}/steam-updates`,
		response: SteamUpdatesDtoSchema,
		since: "v7",
		summary: "Steam game update settings",
		tag: "Versions",
	},
	{
		access: "settings",
		auth: "user",
		body: UpdateSteamSettingsInputSchema,
		method: "PATCH",
		path: `${S}/steam-updates`,
		response: SteamUpdatesDtoSchema,
		since: "v7",
		summary: "Change auto update on start and the beta branch",
		tag: "Versions",
	},
	{
		access: "power",
		auth: "user",
		method: "POST",
		path: `${S}/steam-updates/update`,
		response: SteamUpdateNowResponseSchema,
		since: "v7",
		summary: "Update the game now (restarts a running server)",
		tag: "Versions",
	},
	...CUSTOM_IMAGE_ROUTES,
	...FASTDL_ROUTES,
	...WAKE_LINK_ROUTES,
];
