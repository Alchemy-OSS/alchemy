import { z } from "zod";

import type { Permission } from "./permissions";
import type { ReleaseGate } from "./release";

/**
 * Route types and the helpers every route list of the API registry uses
 * (`openapi.ts` and the feature lists such as `openapi-files.ts`), kept in
 * one place so each list reads them from here.
 */

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type RouteAuth =
	/** No authentication. */
	| "public"
	/** Session cookie / bearer session token, or an API key. */
	| "user"
	/** A session only (API keys get 403 `session_required`). */
	| "session"
	/** Operator session (ADMIN_EMAILS). */
	| "operator";

/**
 * Required access on `/api/servers/{id}/*` routes: a permission, several
 * (all required), "owner" (owner role), or "member" (any access).
 */
export type RouteAccess =
	| Permission
	| readonly Permission[]
	| "owner"
	| "member";

/** The parts of an API key's scope (`ApiKeyScope`) that open operator routes. */
export type OperatorKeyScope = "adoptServers" | "createServers";

export type RouteResponseKind =
	| "json"
	| "stream"
	| "redirect"
	| "svg"
	| "websocket"
	| "file"
	| "multipart";

/**
 * How AI agents may use a route (MCP tools and SDK methods are generated
 * from this table, see `packages/shared/src/agent-routes.ts`). Optional:
 * a route without it becomes a tool with defaults read from its method.
 */
export interface RouteAgent {
	/** Never offered to agents; the reason is shown by the coverage check. */
	readonly deny?: string;
	/** The change cannot be taken back (DELETE routes always count as this). */
	readonly destructive?: boolean;
	/** Spends money: hidden unless purchases are turned on for the agent. */
	readonly purchase?: boolean;
	/** Answer fields (dotted paths) that hold a secret shown only once. */
	readonly secretFields?: readonly string[];
}

export interface ApiRoute {
	/** Can also answer 202 with the same JSON body: what that means. */
	readonly acceptedMeans?: string;
	readonly access?: RouteAccess;
	readonly agent?: RouteAgent;
	readonly auth: RouteAuth;
	/** The request body is raw bytes instead of JSON. */
	readonly binaryBody?: true;
	readonly body?: z.ZodType;
	/**
	 * Takes an `Idempotency-Key` header: a request repeated with the same key
	 * answers 200 with what the first one made.
	 */
	readonly idempotencyKey?: true;
	readonly method: HttpMethod;
	/**
	 * An `operator` route that an operator's API key may also call: the name
	 * of what the key's scope must have. Every other operator route refuses
	 * keys.
	 */
	readonly operatorKey?: OperatorKeyScope;
	readonly path: string;
	readonly query?: z.ZodType;
	/**
	 * The unfinished feature the route belongs to (`./release`): until it is
	 * released the route is not mounted and is left out of the OpenAPI
	 * document, the SDK, the MCP tools and the docs.
	 */
	readonly release?: ReleaseGate;
	/** JSON response body (2xx). */
	readonly response?: z.ZodType;
	readonly responseKind?: RouteResponseKind;
	readonly since: "v1" | "v2" | "v3" | "v4" | "v5" | "v6" | "v7";
	/** The status of a JSON answer when it is not 200: something was created. */
	readonly successStatus?: 201;
	readonly summary: string;
	readonly tag: string;
}

/** Path prefix of every route of one server. */
export const SERVER_PATH = "/api/servers/{id}";

/** `{ ok: true }`, the answer of most change routes. */
export const Ok = z.object({ ok: z.literal(true) });

/** `?path=` of the file routes that need one (`FolderQuerySchema` does not). */
export const PathQuery = z.object({ path: z.string() });

/** One registry entry (typed in place, so the lists read like a table). */
export function route(spec: ApiRoute): ApiRoute {
	return spec;
}
