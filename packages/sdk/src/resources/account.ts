import type { RequestOptions } from "../types";
import { Resource } from "./base";

export class Account extends Resource {
	/** The account behind the API key. */
	get(options?: RequestOptions) {
		return this.http.request("get", "/api/account", options);
	}
}
