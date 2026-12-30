import {
	AdminCreateServerInputSchema,
	AdminServerOptionsSchema,
} from "./admin-servers";
import { CreateServerResponseSchema } from "./api";
import { type ApiRoute, route } from "./openapi-route";

/**
 * Complimentary servers (`apps/server/src/routes/admin-servers.ts`): an
 * operator creates a server on Azure or Hetzner outside checkout and
 * billing. Listed with the other operator routes before `V7_ROUTES`. An
 * operator's API key with `createServers` may call both (`operatorKey`).
 */
export const ADMIN_SERVER_ROUTES: readonly ApiRoute[] = [
	route({
		auth: "operator",
		method: "GET",
		operatorKey: "createServers",
		path: "/api/admin/servers/options",
		response: AdminServerOptionsSchema,
		since: "v7",
		summary:
			"Providers, regions and sizes a complimentary server can be created in",
		tag: "Operator",
	}),
	route({
		auth: "operator",
		body: AdminCreateServerInputSchema,
		method: "POST",
		operatorKey: "createServers",
		path: "/api/admin/servers",
		response: CreateServerResponseSchema,
		since: "v7",
		successStatus: 201,
		summary:
			"Create a complimentary server (no checkout, no billing, no plan limits)",
		tag: "Operator",
	}),
];
