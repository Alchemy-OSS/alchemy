import { z } from "zod";

import type {
	ApiRoute,
	OperatorKeyScope,
	RouteAccess,
	RouteAuth,
	RouteResponseKind,
} from "./openapi-route";
import { IDEMPOTENCY_HEADER, IdempotencyKeySchema } from "./route-queries";

/**
 * One operation of the OpenAPI 3.1 document (`buildOpenApiDocument` in
 * `openapi.ts`): parameters, request body, responses by response kind, auth
 * and a description with the permission, auth note and API version. The API
 * serves the document at `/api/openapi.json`, the SDK types are generated
 * from it, and the docs site renders its API reference from it with
 * fumadocs-openapi.
 */

const NON_WORD_RUN = /[^A-Za-z0-9]+(\w)?/g;

type JsonSchema = Record<string, unknown>;

function jsonSchema(schema: z.ZodType, io: "input" | "output"): JsonSchema {
	const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, {
		io,
		unrepresentable: "any",
	}) as JsonSchema;
	return rest;
}

function queryParameters(schema: z.ZodType): JsonSchema[] {
	const converted = jsonSchema(schema, "input");
	const properties = (converted.properties ?? {}) as Record<string, JsonSchema>;
	const required = new Set((converted.required as string[] | undefined) ?? []);
	return Object.entries(properties).map(([name, property]) => ({
		in: "query",
		name,
		required: required.has(name),
		schema: property,
	}));
}

/** The optional `Idempotency-Key` header (`ApiRoute.idempotencyKey`). */
function idempotencyParameter(): JsonSchema {
	return {
		description:
			"8 to 128 letters, digits, `_`, `-`, `:` or `.`. A repeat with the same key and body creates nothing and answers `200`; with another body it answers `409 idempotency_conflict`.",
		in: "header",
		name: IDEMPOTENCY_HEADER,
		required: false,
		schema: jsonSchema(IdempotencyKeySchema, "input"),
	};
}

function accessDescription(access: RouteAccess | undefined): string | null {
	if (access === undefined) {
		return null;
	}
	if (access === "owner") {
		return "Requires the server owner.";
	}
	if (access === "member") {
		return "Requires any access to the server.";
	}
	const list = typeof access === "string" ? [access] : [...access];
	return `Requires permission: ${list.join(", ")}.`;
}

const SECURITY: Record<RouteAuth, JsonSchema[]> = {
	operator: [{ session: [] }],
	public: [],
	session: [{ session: [] }],
	user: [{ session: [] }, { apiKey: [] }],
};

/** The one line the reference shows about who may call a route. */
const AUTH_NOTES: Record<RouteAuth, string | null> = {
	operator: "Operator session only (`ADMIN_EMAILS`).",
	public: null,
	session: "Session only: API keys get `403 session_required`.",
	user: null,
};

/** Who may call an operator route that also takes keys (`ApiRoute.operatorKey`). */
const OPERATOR_KEY_NOTES: Record<OperatorKeyScope, string> = {
	adoptServers:
		"Operator session (`ADMIN_EMAILS`), or an operator's API key with `adoptServers` in its scope. A key detaches only servers it adopted itself.",
	createServers:
		"Operator session (`ADMIN_EMAILS`), or an operator's API key with `createServers` in its scope.",
};

const TEXT = { type: "string" } as const;
const BINARY = { format: "binary", type: "string" } as const;

/**
 * The 2xx answer of a route whose body is not JSON, by its response kind.
 * JSON routes (and `multipart`, which answers JSON) return `null`.
 */
function specialResponse(
	kind: RouteResponseKind | undefined
): [status: string, response: JsonSchema] | null {
	switch (kind) {
		case "redirect":
			return [
				"302",
				{ description: "Redirect to a short-lived presigned URL" },
			];
		case "websocket":
			return ["101", { description: "WebSocket upgrade" }];
		case "stream":
			return [
				"200",
				{
					content: { "text/event-stream": { schema: TEXT } },
					description: "Server-sent event stream",
				},
			];
		case "svg":
			return [
				"200",
				{
					content: { "image/svg+xml": { schema: TEXT } },
					description: "SVG image",
				},
			];
		case "file":
			return [
				"200",
				{
					content: { "application/octet-stream": { schema: BINARY } },
					description: "File download (`Content-Disposition: attachment`)",
				},
			];
		default:
			return null;
	}
}

/** Every success status of a route that answers JSON, with its description. */
export function jsonSuccesses(
	spec: ApiRoute
): { description: string; status: string }[] {
	const successes = [
		spec.successStatus === 201
			? { description: "Created", status: "201" }
			: { description: "OK", status: "200" },
	];
	if (spec.idempotencyKey) {
		successes.push({
			description: "Already created by a request with the same key",
			status: "200",
		});
	}
	if (spec.acceptedMeans) {
		successes.push({ description: spec.acceptedMeans, status: "202" });
	}
	return successes;
}

function jsonResponse(spec: ApiRoute, description: string): JsonSchema {
	return spec.response
		? {
				content: {
					"application/json": { schema: jsonSchema(spec.response, "output") },
				},
				description,
			}
		: { description };
}

/** The request body: JSON from the route's schema, or the multipart upload form. */
function requestBody(spec: ApiRoute): JsonSchema | null {
	if (spec.responseKind === "multipart") {
		return {
			content: {
				"multipart/form-data": {
					schema: {
						properties: { files: { items: BINARY, type: "array" } },
						required: ["files"],
						type: "object",
					},
				},
			},
			required: true,
		};
	}
	if (spec.binaryBody) {
		return {
			content: { "application/octet-stream": { schema: BINARY } },
			required: true,
		};
	}
	if (!spec.body) {
		return null;
	}
	return {
		content: { "application/json": { schema: jsonSchema(spec.body, "input") } },
		required: true,
	};
}

const ERROR_RESPONSE: JsonSchema = {
	content: {
		"application/json": {
			schema: {
				properties: {
					error: {
						properties: {
							code: { type: "string" },
							details: {},
							message: { type: "string" },
						},
						required: ["code", "message"],
						type: "object",
					},
				},
				required: ["error"],
				type: "object",
			},
		},
	},
	description: "Error (`ApiError`)",
};

/** The OpenAPI operation of one route; `params` are its path parameter names. */
export function operationOf(
	spec: ApiRoute,
	params: readonly string[]
): JsonSchema {
	const parameters: JsonSchema[] = params.map((name) => ({
		in: "path",
		name,
		required: true,
		schema: { type: "string" },
	}));
	if (spec.idempotencyKey) {
		parameters.push(idempotencyParameter());
	}
	if (spec.query) {
		parameters.push(...queryParameters(spec.query));
	}
	const special = specialResponse(spec.responseKind);
	const successes: [string, JsonSchema][] = special
		? [special]
		: jsonSuccesses(spec).map(({ description: text, status }) => [
				status,
				jsonResponse(spec, text),
			]);
	const description = [
		accessDescription(spec.access),
		spec.operatorKey
			? OPERATOR_KEY_NOTES[spec.operatorKey]
			: AUTH_NOTES[spec.auth],
		`Added in API ${spec.since}.`,
	]
		.filter(Boolean)
		.join(" ");
	const operation: JsonSchema = {
		description,
		operationId: `${spec.method.toLowerCase()}${spec.path.replace(NON_WORD_RUN, (_, c: string | undefined) => (c ?? "").toUpperCase())}`,
		parameters,
		responses: { ...Object.fromEntries(successes), default: ERROR_RESPONSE },
		security: SECURITY[spec.operatorKey ? "user" : spec.auth],
		summary: spec.summary,
		tags: [spec.tag],
		"x-alchemy-since": spec.since,
	};
	const body = requestBody(spec);
	if (body) {
		operation.requestBody = body;
	}
	return operation;
}
