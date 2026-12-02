import type { RequestOptions, Schemas } from "../types";
import { type Query, Resource } from "./base";

/**
 * Minecraft Java datapacks from Modrinth, in the active world's
 * `datapacks` folder. A change takes effect after `/reload` or a restart.
 */
export class Datapacks extends Resource {
	installed(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/datapacks", {
			...options,
			params: { id },
		});
	}

	search(
		id: string,
		query: Query<"/api/servers/{id}/datapacks/search"> = {},
		options?: RequestOptions
	) {
		return this.http.request("get", "/api/servers/{id}/datapacks/search", {
			...options,
			params: { id },
			query,
		});
	}

	versions(id: string, projectId: string, options?: RequestOptions) {
		return this.http.request(
			"get",
			"/api/servers/{id}/datapacks/projects/{projectId}/versions",
			{ ...options, params: { id, projectId } }
		);
	}

	/** Install a datapack, or update one with `replaces`. */
	install(
		id: string,
		body: Schemas["InstallDatapackInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/datapacks/install", {
			...options,
			body,
			params: { id },
		});
	}

	remove(
		id: string,
		body: Schemas["RemoveDatapackInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/datapacks/remove", {
			...options,
			body,
			params: { id },
		});
	}
}
