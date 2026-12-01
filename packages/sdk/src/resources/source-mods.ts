import type { RequestOptions, Schemas } from "../types";
import { Resource } from "./base";

/**
 * Plugins of the Source games: SourceMod on Team Fortress 2 and Left 4
 * Dead 2, CounterStrikeSharp on Counter-Strike 2. Needs a key with `mods`.
 * Every route but {@link get} answers 409 `mods_unsupported` for other
 * games. Nothing takes a URL: the API resolves every download itself.
 */
export class SourceMods extends Resource {
	/**
	 * The framework, the installed plugins and the catalog. For a game
	 * without plugins the lists are empty and `reason` says why.
	 */
	get(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/source-mods", {
			...options,
			params: { id },
		});
	}

	/** Install the plugin framework, or update it to the newest build. */
	installFramework(id: string, options?: RequestOptions) {
		return this.http.request(
			"post",
			"/api/servers/{id}/source-mods/framework/install",
			{ ...options, params: { id } }
		);
	}

	/** Remove the plugin framework together with all of its plugins. */
	removeFramework(id: string, options?: RequestOptions) {
		return this.http.request(
			"post",
			"/api/servers/{id}/source-mods/framework/remove",
			{ ...options, params: { id } }
		);
	}

	/**
	 * Install a catalog entry, or update it. Configuration files that are
	 * already on the server are kept; the answer lists them.
	 */
	install(id: string, catalogId: string, options?: RequestOptions) {
		return this.http.request(
			"post",
			"/api/servers/{id}/source-mods/catalog/install",
			{ ...options, body: { catalogId }, params: { id } }
		);
	}

	/** Remove the files a catalog entry installed; its configuration stays. */
	remove(id: string, catalogId: string, options?: RequestOptions) {
		return this.http.request(
			"post",
			"/api/servers/{id}/source-mods/catalog/remove",
			{ ...options, body: { catalogId }, params: { id } }
		);
	}

	/** Switch a plugin off (`disabled: true`) or back on, by its file name. */
	togglePlugin(
		id: string,
		name: string,
		disabled: boolean,
		options?: RequestOptions
	) {
		return this.http.request(
			"post",
			"/api/servers/{id}/source-mods/plugins/toggle",
			{ ...options, body: { disabled, name }, params: { id } }
		);
	}

	/** Delete a plugin, switched on or off. Its configuration stays. */
	removePlugin(id: string, name: string, options?: RequestOptions) {
		return this.http.request(
			"post",
			"/api/servers/{id}/source-mods/plugins/remove",
			{ ...options, body: { name }, params: { id } }
		);
	}

	/**
	 * Load plugin changes on a running server. False when the server is not
	 * running or its framework cannot reload plugins; then they load at the
	 * next start.
	 */
	async refreshPlugins(id: string, options?: RequestOptions): Promise<boolean> {
		const { refreshed } = await this.http.request(
			"post",
			"/api/servers/{id}/source-mods/plugins/refresh",
			{ ...options, params: { id } }
		);
		return refreshed;
	}

	/** The game admins, read from the framework's admin file. */
	admins(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/source-mods/admins", {
			...options,
			params: { id },
		});
	}

	/**
	 * Replace the game admins. Entries of the file that the API does not
	 * manage are kept. `reloaded` in the answer is true when the running
	 * server was told to read the file again.
	 */
	saveAdmins(
		id: string,
		admins: Schemas["SaveSourceAdminsInput"]["admins"],
		options?: RequestOptions
	) {
		return this.http.request("put", "/api/servers/{id}/source-mods/admins", {
			...options,
			body: { admins },
			params: { id },
		});
	}
}
