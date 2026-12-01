import { AlchemyError } from "../errors";
import type { BackupExcludeSettings, RequestOptions, Schemas } from "../types";
import { type Query, Resource } from "./base";

export class Backups extends Resource {
	list(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/backups", {
			...options,
			params: { id },
		});
	}

	create(
		id: string,
		body: Schemas["CreateBackupInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/backups", {
			...options,
			body,
			params: { id },
		});
	}

	restore(id: string, backupId: string, options?: RequestOptions) {
		return this.http.request(
			"post",
			"/api/servers/{id}/backups/{backupId}/restore",
			{ ...options, params: { backupId, id } }
		);
	}

	copyOffsite(id: string, backupId: string, options?: RequestOptions) {
		return this.http.request(
			"post",
			"/api/servers/{id}/backups/{backupId}/offsite",
			{ ...options, params: { backupId, id } }
		);
	}

	delete(
		id: string,
		backupId: string,
		query: Query<"/api/servers/{id}/backups/{backupId}", "delete"> = {},
		options?: RequestOptions
	) {
		return this.http.request("delete", "/api/servers/{id}/backups/{backupId}", {
			...options,
			params: { backupId, id },
			query,
		});
	}

	/** A short-lived link to download an offsite backup. */
	async downloadUrl(
		id: string,
		backupId: string,
		options?: RequestOptions
	): Promise<string> {
		const response = await this.http.send(
			"get",
			"/api/servers/{id}/backups/{backupId}/download",
			{ ...options, params: { backupId, id } }
		);
		const location = response.headers.get("location");
		if (!location) {
			throw new AlchemyError("The API did not return a download link");
		}
		return location;
	}

	/** What backups of the server leave out: presets and own patterns. */
	async exclude(
		id: string,
		options?: RequestOptions
	): Promise<BackupExcludeSettings> {
		const { settings } = await this.http.request(
			"get",
			"/api/servers/{id}/backups/exclude",
			{ ...options, params: { id } }
		);
		return settings as BackupExcludeSettings;
	}

	/**
	 * Replace what backups of the server leave out. Patterns work like a
	 * `.gitignore` file without `!`, relative to the data root; presets
	 * such as `"logs"` never leave out world files. The answer is the saved
	 * list, with duplicates dropped and patterns cleaned up.
	 */
	async setExclude(
		id: string,
		body: Schemas["BackupExcludeSettingsInput"],
		options?: RequestOptions
	): Promise<BackupExcludeSettings> {
		const { settings } = await this.http.request(
			"put",
			"/api/servers/{id}/backups/exclude",
			{ ...options, body, params: { id } }
		);
		return settings as BackupExcludeSettings;
	}

	/**
	 * Backup space: the GB of offsite copies the server may keep (plan
	 * allowance plus extra GB bought as the backup space add-on), what is
	 * used, the retention rule and the copies it would remove next.
	 */
	storage(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/backup-storage", {
			...options,
			params: { id },
		});
	}

	/** Set the retention rule of offsite copies and the automatic offsite copy. */
	updateStorage(
		id: string,
		body: Schemas["UpdateBackupStorageInput"],
		options?: RequestOptions
	) {
		return this.http.request("patch", "/api/servers/{id}/backup-storage", {
			...options,
			body,
			params: { id },
		});
	}

	/**
	 * Buy, change or remove extra backup space (GB a month). This spends
	 * money: the key needs the billing permission.
	 */
	setStorageQuantity(
		id: string,
		body: Schemas["SetBackupStorageQuantityInput"],
		options?: RequestOptions
	) {
		return this.http.request(
			"patch",
			"/api/servers/{id}/backup-storage/quantity",
			{ ...options, body, params: { id } }
		);
	}

	/** Mark an offsite copy as kept, so the retention rule never removes it. */
	keep(
		id: string,
		backupId: string,
		body: Schemas["KeepBackupInput"],
		options?: RequestOptions
	) {
		return this.http.request(
			"patch",
			"/api/servers/{id}/backup-storage/backups/{backupId}",
			{ ...options, body, params: { backupId, id } }
		);
	}
}
