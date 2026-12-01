import type { RequestOptions, Schemas } from "../types";
import { type Query, Resource } from "./base";

export class Mods extends Resource {
	installed(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/mods", {
			...options,
			params: { id },
		});
	}

	search(
		id: string,
		query: Query<"/api/servers/{id}/mods/search"> = {},
		options?: RequestOptions
	) {
		return this.http.request("get", "/api/servers/{id}/mods/search", {
			...options,
			params: { id },
			query,
		});
	}

	versions(
		id: string,
		projectId: string,
		query: Query<"/api/servers/{id}/mods/projects/{projectId}/versions"> = {},
		options?: RequestOptions
	) {
		return this.http.request(
			"get",
			"/api/servers/{id}/mods/projects/{projectId}/versions",
			{ ...options, params: { id, projectId }, query }
		);
	}

	install(
		id: string,
		body: Schemas["InstallModInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/mods/install", {
			...options,
			body,
			params: { id },
		});
	}

	remove(
		id: string,
		body: Schemas["RemoveModInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/mods/remove", {
			...options,
			body,
			params: { id },
		});
	}
}
