import type { components, paths } from "./generated/api";

/** Every named type of the API contract, for example `Schemas["Stats"]`. */
export type Schemas = components["schemas"];

export type HttpMethod = "delete" | "get" | "patch" | "post" | "put";
export type ApiPath = keyof paths;

/** The operation behind a method and a path; `never` when there is none. */
export type Operation<P extends ApiPath, M extends HttpMethod> =
	paths[P] extends Record<M, infer O> ? (O extends object ? O : never) : never;

export type PathParamsOf<O> = O extends { parameters: { path: infer T } }
	? T
	: never;

export type QueryOf<O> = O extends { parameters: { query?: infer T } }
	? NonNullable<T>
	: never;

export type BodyOf<O> = O extends {
	requestBody: { content: { "application/json": infer T } };
}
	? T
	: never;

/** The JSON body of a 200 answer; `unknown` for routes without a schema. */
export type ResponseOf<O> = O extends {
	responses: { 200: { content: { "application/json": infer T } } };
}
	? T
	: unknown;

export interface RequestOptions {
	/** Extra request headers. `Authorization` cannot be overridden. */
	headers?: Record<string, string>;
	/** Cancels the request (and its retries). */
	signal?: AbortSignal;
	/** Time limit of each attempt, in milliseconds. */
	timeoutMs?: number;
}

type ParamsField<O> = [PathParamsOf<O>] extends [never]
	? { params?: undefined }
	: { params: PathParamsOf<O> };

type BodyField<O> = [BodyOf<O>] extends [never]
	? { body?: undefined }
	: { body: BodyOf<O> };

type QueryField<O> = [QueryOf<O>] extends [never]
	? { query?: undefined }
	: // biome-ignore lint/complexity/noBannedTypes: `{}` asks "are all keys optional?"
		{} extends QueryOf<O>
		? { query?: QueryOf<O> }
		: { query: QueryOf<O> };

export type CallOptions<O> = RequestOptions &
	ParamsField<O> &
	BodyField<O> &
	QueryField<O>;

/**
 * The options argument: optional when the route needs nothing, and a type
 * error when the path has no such method.
 */
export type CallArgs<O> = [O] extends [never]
	? [error: "This path does not support this method"]
	: // biome-ignore lint/complexity/noBannedTypes: `{}` asks "are all keys optional?"
		{} extends CallOptions<O>
		? [options?: CallOptions<O>]
		: [options: CallOptions<O>];

// ---- Named types most programs need ---------------------------------------

export type GameServer = Schemas["GameServerDto"];
export type ServerStatus = Schemas["ServerStatus"];
export type PowerState = Schemas["PowerState"];
export type PowerAction = Schemas["PowerAction"];
export type Stats = Schemas["Stats"];
export type PlanId = Schemas["PlanId"];
export type GameId = Schemas["GameId"];
export type LocationId = Schemas["LocationId"];
export type Permission = Schemas["Permission"];
export type CreateServerInput = Schemas["CreateServerInput"];
export type UpdateServerInput = Schemas["UpdateServerInput"];
export type ServerSocketMessage = Schemas["ServerSocketMessage"];
export type ClientSocketMessage = Schemas["ClientSocketMessage"];
export type NotificationPayload = Schemas["NotificationPayload"];
export type NotificationEvent = Schemas["NotificationEvent"];
/**
 * What backups leave out, as the API answers it. The contract cleans the
 * list up with a transform, which the generated answer type cannot follow,
 * so this is the request shape with every field filled in.
 */
export type BackupExcludeSettings = Required<
	Schemas["BackupExcludeSettingsInput"]
>;
