import { safeSiteFileName } from "@alchemy/shared/site-files";
import type { SiteFileDto, SiteFilesResponse } from "@alchemy/shared/sites";

import { ApiHttpError, badRequest, conflict, notFound } from "../lib/errors";
import type { ByteRange, PublicFileBody } from "./public-files/types";
import { SitePages } from "./sites-pages";
import type {
	SiteActor,
	SiteFileRecord,
	SitePageRecord,
	SiteRecord,
	SiteServerView,
} from "./sites-repo";

/** Files of a site: upload, list, delete and public delivery. */
export class SiteFiles extends SitePages {
	// -----------------------------------------------------------------------
	// Files
	// -----------------------------------------------------------------------

	async listFiles(server: SiteServerView): Promise<SiteFilesResponse> {
		const site = await this.requireSite(server);
		const files = await this.repo.listFiles(site.id);
		return {
			files: files.map((file) => this.fileDto(file)),
			usage: await this.usage(site.id),
		};
	}

	/**
	 * Store one uploaded file. The name is reduced to a safe one and every
	 * cap (file size, file count, total size) is checked before a single
	 * byte reaches the store.
	 */
	async addFile(
		server: SiteServerView,
		upload: { body: Blob; name: string },
		actor: SiteActor
	): Promise<SiteFileDto> {
		const site = await this.requireSite(server);
		this.assertEnabled();
		const name = safeSiteFileName(upload.name);
		if (!name) {
			throw badRequest(
				"That file name cannot be used. Use letters, digits, dots and hyphens"
			);
		}
		const limits = this.limits();
		const sizeBytes = upload.body.size;
		if (sizeBytes > limits.maxFileBytes) {
			throw new ApiHttpError(
				413,
				"file_too_large",
				`${name} is larger than the largest file a website can hold`
			);
		}
		const files = await this.repo.listFiles(site.id);
		const existing = files.find((file) => file.name === name) ?? null;
		if (!existing && files.length >= limits.maxFiles) {
			throw conflict(
				`A website can hold at most ${limits.maxFiles} files`,
				"file_limit"
			);
		}
		const used = files.reduce((sum, file) => sum + file.sizeBytes, 0);
		if (used - (existing?.sizeBytes ?? 0) + sizeBytes > limits.maxTotalBytes) {
			throw conflict(
				"The website's storage is full. Delete files to make room",
				"storage_limit"
			);
		}
		const store = this.store(server.id);
		await store.put(name, upload.body);
		let record: SiteFileRecord;
		try {
			record = await this.repo.upsertFile({
				name,
				serverId: server.id,
				siteId: site.id,
				sizeBytes,
				uploadedBy: actor.userId,
			});
		} catch (error) {
			if (!existing) {
				await store.delete(name).catch(() => undefined);
			}
			throw error;
		}
		await this.activity({
			message: `Website file ${name} uploaded`,
			metadata: { name, sizeBytes },
			serverId: server.id,
			type: "site.file_uploaded",
			userId: actor.userId,
		});
		return this.fileDto(record);
	}

	async deleteFile(
		server: SiteServerView,
		fileId: string,
		actor: SiteActor
	): Promise<void> {
		const site = await this.requireSite(server);
		const file = await this.repo.findFile(site.id, fileId);
		if (!file) {
			throw notFound("File not found");
		}
		await this.store(server.id).delete(file.name);
		await this.repo.deleteFile(site.id, fileId);
		await this.activity({
			message: `Website file ${file.name} deleted`,
			metadata: { name: file.name },
			serverId: server.id,
			type: "site.file_deleted",
			userId: actor.userId,
		});
	}

	/** Open a stored file of a live site for the public (null: no such file). */
	async openFile(
		site: SiteRecord,
		name: string,
		range?: ByteRange
	): Promise<{ body: PublicFileBody; file: SiteFileRecord } | null> {
		const file = await this.repo.findFileByName(site.id, name);
		if (!file) {
			return null;
		}
		const body = await this.store(site.serverId).get(file.name, range);
		return body ? { body, file } : null;
	}

	/** The record of a file of a site (no bytes). */
	findFile(site: SiteRecord, name: string): Promise<SiteFileRecord | null> {
		return this.repo.findFileByName(site.id, name);
	}

	/** A page of a site by its slug. */
	findPage(site: SiteRecord, slug: string): Promise<SitePageRecord | null> {
		return this.repo.findPageBySlug(site.id, slug);
	}

	/** Pages of a site in navigation order. */
	pagesOf(site: SiteRecord): Promise<SitePageRecord[]> {
		return this.repo.listPages(site.id);
	}
}
