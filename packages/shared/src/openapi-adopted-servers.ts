import {
	AdoptServerInputSchema,
	AdoptServerResponseSchema,
	DetachServerResponseSchema,
	MoveAdoptedServerInputSchema,
	MoveAdoptedServerResponseSchema,
} from "./adopted-servers";
import { type ApiRoute, route } from "./openapi-route";

/**
 * Adopted servers (`apps/server/src/routes/admin-adopted.ts`, #55). An
 * operator's API key with `adoptServers` may adopt and detach (`operatorKey`,
 * #109); it detaches only the servers it adopted itself.
 */
export const ADOPTED_SERVER_ROUTES: readonly ApiRoute[] = [
	route({
		auth: "operator",
		body: AdoptServerInputSchema,
		method: "POST",
		operatorKey: "adoptServers",
		path: "/api/admin/servers/adopt",
		response: AdoptServerResponseSchema,
		since: "v7",
		successStatus: 201,
		summary:
			"Adopt a machine that already runs a game (never billed or deleted; the agent token is shown once)",
		tag: "Operator",
	}),
	route({
		auth: "operator",
		method: "POST",
		operatorKey: "adoptServers",
		path: "/api/admin/servers/{serverId}/detach",
		response: DetachServerResponseSchema,
		since: "v7",
		summary:
			"Detach an adopted server: revoke its agent token and forget it, leaving the machine as it is",
		tag: "Operator",
	}),
	route({
		auth: "operator",
		body: MoveAdoptedServerInputSchema,
		method: "POST",
		path: "/api/admin/servers/{serverId}/moved",
		response: MoveAdoptedServerResponseSchema,
		since: "v7",
		summary:
			"Set the address or place of an adopted server whose machine moved (only the record changes)",
		tag: "Operator",
	}),
];
