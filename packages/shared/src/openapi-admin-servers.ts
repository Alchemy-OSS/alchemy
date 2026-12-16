import {
	AdminCreateServerInputSchema,
	AdminServerOptionsSchema,
} from "./admin-servers";
import { CreateServerResponseSchema } from "./api";
import { type ApiRoute, route } from "./openapi-route";

/**
 * Complimentary servers (`apps/server/src/routes/admin-servers.ts`): an
 * operator creates a server on Azure or Hetzner outside checkout and
 * billing. Listed with the other operator routes before `V7_ROUTES`. The
 * two operator routes an API key may call (`operatorKey`).
 */
export const ADMIN_SERVER_ROUTES: readonly ApiRoute[] = [
	route({
		auth: "operator",
		method: "GET",
		operatorKey: true,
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
		operatorKey: true,
		path: "/api/admin/servers",
		response: CreateServerResponseSchema,
		since: "v7",
		summary:
			"Create a complimentary server (no checkout, no billing, no plan limits)",
		tag: "Operator",
	}),
];
