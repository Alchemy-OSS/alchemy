import type { RequestOptions, Schemas } from "../types";
import { Resource } from "./base";

export class Players extends Resource {
	/** Who is online right now. */
	list(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/players", {
			...options,
			params: { id },
		});
	}

	/** Kick, ban, op or whitelist a player. */
	action(
		id: string,
		body: Schemas["PlayerActionInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/players/action", {
			...options,
			body,
			params: { id },
		});
	}

	/** The op, whitelist and ban lists. */
	lists(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/players/lists", {
			...options,
			params: { id },
		});
	}
}
