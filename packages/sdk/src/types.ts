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

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
	? Omit<T, K>
	: never;

/**
 * An operation whose JSON body leaves out the fields `K`. The generated
 * route methods (`client.routes`) never offer the fields agents are not
 * given (`OMITTED_INPUT_FIELDS` in the platform's agent route rules).
 */
export type WithoutBodyFields<O, K extends PropertyKey> = O extends {
	requestBody: { content: { "application/json": infer T } };
}
	? Omit<O, "requestBody"> & {
			requestBody: { content: { "application/json": DistributiveOmit<T, K> } };
		}
	: O;

type JsonOf<R> = R extends { content: { "application/json": infer T } }
	? T
	: unknown;

/** The JSON body of a 200 or 201 answer; `unknown` for routes without a schema. */
export type ResponseOf<O> = O extends { responses: { 200: infer R } }
	? JsonOf<R>
	: O extends { responses: { 201: infer R } }
		? JsonOf<R>
		: unknown;

export interface RequestOptions {
	/** Extra request headers. `Authorization` cannot be overridden. */
	headers?: Record<string, string>;
	/** Cancels the request (and its retries). */
	signal?: AbortSignal;
	/**
	 * Time limit of each attempt, in milliseconds. Long work that the API goes
	 * on with after its answer is followed without a limit: use `signal`.
	 */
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
