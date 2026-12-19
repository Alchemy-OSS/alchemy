import type { RequestOptions, Schemas } from "../types";
import { type Query, Resource } from "./base";

/** Routes that need no API key. */
export class Platform extends Resource {
	/** Games, plans, locations and platform features. */
	catalog(options?: RequestOptions) {
		return this.http.request("get", "/api/catalog", options) as Promise<
			Record<string, unknown>
		>;
	}

	/** Live stock per plan and location. */
	availability(options?: RequestOptions) {
		return this.http.request("get", "/api/plans/availability", options);
	}

	/** Value offers and whether each is in stock in each open region now. */
	valueStock(options?: RequestOptions) {
		return this.http.request("get", "/api/catalog/value", options);
	}

	minecraftVersions(
		query: Query<"/api/catalog/minecraft/versions">,
		options?: RequestOptions
	) {
		return this.http.request("get", "/api/catalog/minecraft/versions", {
			...options,
			query,
		});
	}

	/** Platform status and uptime history. */
	status(options?: RequestOptions) {
		return this.http.request("get", "/api/status", options);
	}

	/** The public status of a server that turned its status page on. */
	serverStatus(label: string, options?: RequestOptions) {
		return this.http.request("get", "/api/public/servers/{label}", {
			...options,
			params: { label },
		});
	}

	/** Wake a sleeping server that allows public wakes. */
	wakeServer(
		label: string,
		body: Schemas["PublicWakeInput"] = {},
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/public/servers/{label}/wake", {
			...options,
			body,
			params: { label },
		});
	}
}
