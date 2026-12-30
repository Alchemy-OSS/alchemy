import type { RequestOptions, Schemas } from "../types";
import { Resource } from "./base";

export class Worlds extends Resource {
	/** `sizes: true` also measures each world (`sizeBytes`), which takes longer. */
	list(id: string, options: RequestOptions & { sizes?: boolean } = {}) {
		const { sizes, ...request } = options;
		return this.http.request("get", "/api/servers/{id}/worlds", {
			...request,
			params: { id },
			...(sizes ? { query: { sizes: "true" as const } } : {}),
		});
	}

	activate(
		id: string,
		body: Schemas["ActivateWorldInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/worlds/activate", {
			...options,
			body,
			params: { id },
		});
	}

	reset(
		id: string,
		body: Schemas["ResetWorldInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/worlds/reset", {
			...options,
			body,
			params: { id },
		});
	}

	import(
		id: string,
		body: Schemas["ImportWorldInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/worlds/import", {
			...options,
			body,
			params: { id },
		});
	}

	/** Pack a world into a zip in the server's files. */
	export(id: string, name: string, options?: RequestOptions) {
		return this.http.request("post", "/api/servers/{id}/worlds/download", {
			...options,
			body: { name },
			params: { id },
		});
	}

	delete(id: string, name: string, options?: RequestOptions) {
		return this.http.request("delete", "/api/servers/{id}/worlds/{name}", {
			...options,
			params: { id, name },
		});
	}
}
