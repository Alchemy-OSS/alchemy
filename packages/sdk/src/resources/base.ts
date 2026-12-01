import type { HttpClient } from "../http";
import type { ApiPath, BodyOf, HttpMethod, Operation, QueryOf } from "../types";

/** The JSON body of a route; the method is `post` unless another is named. */
export type Body<P extends ApiPath, M extends HttpMethod = "post"> = BodyOf<
	Operation<P, M>
>;

/** The query of a route; the method is `get` unless another is named. */
export type Query<P extends ApiPath, M extends HttpMethod = "get"> = QueryOf<
	Operation<P, M>
>;

/** A group of client methods that share the client's connection. */
export class Resource {
	protected readonly http: HttpClient;

	constructor(http: HttpClient) {
		this.http = http;
	}
}
