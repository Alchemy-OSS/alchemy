import type { ApiRoute } from "./openapi";
import {
	PublicWakeInputSchema,
	PublicWakeResponseSchema,
} from "./public-status";
import { WakeLinkDtoSchema, WakeLinkStatusDtoSchema } from "./wake-link";

const LINK = "/api/servers/{id}/wake-link";
const PAGE = "/api/public/wake/{token}";
const PLAYERS_ONLY =
	"For players who hold the link; agents use get_server and wake_server.";

/** Wake link routes (#49), part of `API_ROUTES`. */
export const WAKE_LINK_ROUTES: readonly ApiRoute[] = [
	{
		access: "settings",
		auth: "user",
		method: "GET",
		path: LINK,
		response: WakeLinkDtoSchema,
		since: "v7",
		summary: "Wake link of a server",
		tag: "Servers",
	},
	{
		access: "settings",
		auth: "user",
		method: "POST",
		path: LINK,
		response: WakeLinkDtoSchema,
		since: "v7",
		summary: "Create a new wake link (the old one stops working)",
		tag: "Servers",
	},
	{
		access: "settings",
		auth: "user",
		method: "DELETE",
		path: LINK,
		response: WakeLinkDtoSchema,
		since: "v7",
		summary: "Turn the wake link off",
		tag: "Servers",
	},
	{
		agent: { deny: PLAYERS_ONLY },
		auth: "public",
		method: "GET",
		path: PAGE,
		response: WakeLinkStatusDtoSchema,
		since: "v7",
		summary: "Server state behind a wake link",
		tag: "Public",
	},
	{
		agent: { deny: PLAYERS_ONLY },
		auth: "public",
		body: PublicWakeInputSchema,
		method: "POST",
		path: PAGE,
		response: PublicWakeResponseSchema,
		since: "v7",
		summary: "Wake a server with its wake link",
		tag: "Public",
	},
];
