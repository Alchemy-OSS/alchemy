import type { RequestOptions, Schemas } from "../types";
import { Resource } from "./base";

export class Domains extends Resource {
	list(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/domains", {
			...options,
			params: { id },
		});
	}

	add(
		id: string,
		body: Schemas["AddCustomDomainInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/domains", {
			...options,
			body,
			params: { id },
		});
	}

	verify(id: string, host: string, options?: RequestOptions) {
		return this.http.request(
			"post",
			"/api/servers/{id}/domains/{host}/verify",
			{
				...options,
				params: { host, id },
			}
		);
	}

	remove(id: string, host: string, options?: RequestOptions) {
		return this.http.request("delete", "/api/servers/{id}/domains/{host}", {
			...options,
			params: { host, id },
		});
	}

	/** Whether a vanity subdomain label is free. */
	available(label: string, options?: RequestOptions) {
		return this.http.request("get", "/api/subdomains/{label}/available", {
			...options,
			params: { label },
		});
	}
}
