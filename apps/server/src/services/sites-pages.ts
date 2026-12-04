import { siteFileDelivery } from "@alchemy/shared/site-files";
import {
	type CreateSitePageInput,
	isValidPageSlug,
	type ReorderSitePagesInput,
	SITE_HOME_SLUG,
	type SitePageDto,
	type SitePageSummaryDto,
	type SitePreviewInput,
	siteHostname,
	sitePagePath,
	slugFromTitle,
	type UpdateSitePageInput,
} from "@alchemy/shared/sites";

import { badRequest, conflict, notFound } from "../lib/errors";
import { renderPage, type SiteBlockContext } from "../sites/blocks";
import { renderSiteDocument, reportHref } from "../sites/document";
import { serverState } from "./sites-checks";
import { SiteCore } from "./sites-core";
import type {
	SiteActor,
	SitePagePatch,
	SitePageRecord,
	SiteRecord,
	SiteServerView,
} from "./sites-repo";
import { SiteDuplicateError } from "./sites-repo";

/** Pages of a site and their rendering (the panel preview and the public document). */
export class SitePages extends SiteCore {
	// -----------------------------------------------------------------------
	// Pages
	// -----------------------------------------------------------------------

	async listPages(server: SiteServerView): Promise<SitePageSummaryDto[]> {
		const site = await this.requireSite(server);
		const pages = await this.repo.listPages(site.id);
		return pages.map((page) => this.pageSummary(page));
	}

	async getPage(server: SiteServerView, pageId: string): Promise<SitePageDto> {
		const site = await this.requireSite(server);
		const page = await this.repo.findPage(site.id, pageId);
		if (!page) {
			throw notFound("Page not found");
		}
		return this.pageDto(page);
	}

	/** A free slug for a new page: the wanted one, else it with a number after it. */
	protected async freeSlug(
		siteId: string,
		title: string,
		count: number
	): Promise<string> {
		const base = slugFromTitle(title) ?? `page-${count + 1}`;
		for (let attempt = 1; attempt <= count + 2; attempt += 1) {
			const slug = attempt === 1 ? base : `${base}-${attempt}`;
			if (
				isValidPageSlug(slug) &&
				!(await this.repo.findPageBySlug(siteId, slug))
			) {
				return slug;
			}
		}
		throw conflict("Choose an address for this page", "slug_taken");
	}

	async createPage(
		server: SiteServerView,
		input: {
			body: string;
			inNav: boolean;
			slug?: string;
			title: string;
		} & Pick<CreateSitePageInput, "title">,
		actor: SiteActor
	): Promise<SitePageDto> {
		const site = await this.requireSite(server);
		const pages = await this.repo.listPages(site.id);
		const { maxPages } = this.limits();
		if (pages.length >= maxPages) {
			throw conflict(
				`A website can have at most ${maxPages} pages`,
				"page_limit"
			);
		}
		if (input.slug && (await this.repo.findPageBySlug(site.id, input.slug))) {
			throw conflict("Another page already uses that address", "slug_taken");
		}
		const slug =
			input.slug ?? (await this.freeSlug(site.id, input.title, pages.length));
		let page: SitePageRecord;
		try {
			page = await this.repo.insertPage({
				body: input.body,
				inNav: input.inNav,
				order: pages.reduce((max, entry) => Math.max(max, entry.order), -1) + 1,
				serverId: server.id,
				siteId: site.id,
				slug,
				title: input.title,
			});
		} catch (error) {
			if (error instanceof SiteDuplicateError) {
				throw conflict("Another page already uses that address", "slug_taken");
			}
			throw error;
		}
		await this.activity({
			message: `Website page "${page.title}" created`,
			metadata: { slug: page.slug },
			serverId: server.id,
			type: "site.page_created",
			userId: actor.userId,
		});
		return this.pageDto(page);
	}

	async updatePage(
		server: SiteServerView,
		pageId: string,
		input: {
			body?: string;
			inNav?: boolean;
			slug?: string;
			title?: string;
		} & Partial<UpdateSitePageInput>,
		actor: SiteActor
	): Promise<SitePageDto> {
		const site = await this.requireSite(server);
		const page = await this.repo.findPage(site.id, pageId);
		if (!page) {
			throw notFound("Page not found");
		}
		if (input.slug !== undefined && input.slug !== page.slug) {
			if (page.slug === SITE_HOME_SLUG) {
				throw badRequest("The home page keeps its address");
			}
			if (
				input.slug === SITE_HOME_SLUG ||
				(await this.repo.findPageBySlug(site.id, input.slug))
			) {
				throw conflict("Another page already uses that address", "slug_taken");
			}
		}
		const patch: SitePagePatch = {};
		for (const key of ["body", "inNav", "slug", "title"] as const) {
			if (input[key] !== undefined && input[key] !== page[key]) {
				(patch as Record<string, unknown>)[key] = input[key];
			}
		}
		if (Object.keys(patch).length === 0) {
			return this.pageDto(page);
		}
		let updated: SitePageRecord | null;
		try {
			updated = await this.repo.updatePage(site.id, pageId, patch);
		} catch (error) {
			if (error instanceof SiteDuplicateError) {
				throw conflict("Another page already uses that address", "slug_taken");
			}
			throw error;
		}
		await this.activity({
			message: `Website page "${(updated ?? page).title}" saved`,
			metadata: { fields: Object.keys(patch), slug: (updated ?? page).slug },
			serverId: server.id,
			type: "site.page_saved",
			userId: actor.userId,
		});
		return this.pageDto(updated ?? page);
	}

	async deletePage(
		server: SiteServerView,
		pageId: string,
		actor: SiteActor
	): Promise<void> {
		const site = await this.requireSite(server);
		const page = await this.repo.findPage(site.id, pageId);
		if (!page) {
			throw notFound("Page not found");
		}
		if (page.slug === SITE_HOME_SLUG) {
			throw conflict("The home page cannot be deleted", "home_page");
		}
		await this.repo.deletePage(site.id, pageId);
		await this.activity({
			message: `Website page "${page.title}" deleted`,
			metadata: { slug: page.slug },
			serverId: server.id,
			type: "site.page_deleted",
			userId: actor.userId,
		});
	}

	async reorderPages(
		server: SiteServerView,
		input: { pageIds: string[] } & ReorderSitePagesInput
	): Promise<SitePageSummaryDto[]> {
		const site = await this.requireSite(server);
		const pages = await this.repo.listPages(site.id);
		const known = new Set(pages.map((page) => page.id));
		const wanted = new Set(input.pageIds);
		if (
			wanted.size !== input.pageIds.length ||
			wanted.size !== known.size ||
			input.pageIds.some((id) => !known.has(id))
		) {
			throw badRequest("List every page of the website exactly once");
		}
		for (const [order, pageId] of input.pageIds.entries()) {
			await this.repo.updatePage(site.id, pageId, { order });
		}
		const reordered = await this.repo.listPages(site.id);
		return reordered.map((page) => this.pageSummary(page));
	}

	// -----------------------------------------------------------------------
	// Rendering
	// -----------------------------------------------------------------------

	/** What the data blocks of a page show. */
	async blockContext(
		site: SiteRecord,
		server: SiteServerView
	): Promise<SiteBlockContext> {
		const files = await this.repo.listFiles(site.id);
		return {
			files: files
				.filter((file) => siteFileDelivery(file.name).kind === "download")
				.map((file) => ({ name: file.name, sizeBytes: file.sizeBytes })),
			server: {
				address: server.address,
				autoWake: server.autoWake,
				gameName: server.gameName,
				name: server.name,
				state: serverState(server),
			},
		};
	}

	/** A whole HTML page of a site. `host` is the host the visitor asked for. */
	async renderDocument(options: {
		body: string;
		host: string | null;
		pageTitle: string;
		preview: boolean;
		server: SiteServerView;
		site: SiteRecord;
		slug: string | null;
	}): Promise<string> {
		const { server, site } = options;
		const pages = await this.repo.listPages(site.id);
		const origin = options.host ? this.origin(options.host) : null;
		return renderSiteDocument({
			accent: site.accent,
			bodyHtml: renderPage(options.body, await this.blockContext(site, server)),
			canonical:
				origin && options.slug !== null && !options.preview
					? `${origin}${sitePagePath(options.slug)}`
					: null,
			footer: {
				platformUrl: this.settings.publicWebUrl,
				reportHref: reportHref({
					host: options.host ?? site.label,
					publicWebUrl: this.settings.publicWebUrl,
					supportEmail: this.settings.supportEmail,
				}),
			},
			nav: pages
				.filter((page) => page.inNav)
				.map((page) => ({
					current: page.slug === options.slug,
					path: sitePagePath(page.slug),
					title: page.title,
				})),
			pageTitle: options.pageTitle,
			...(options.preview
				? { preview: { baseHref: origin ? `${origin}/` : null } }
				: {}),
			siteTitle: site.title,
			tagline: site.tagline,
		});
	}

	/** The preview of unsaved Markdown, made by the same renderer as the public site. */
	async preview(
		server: SiteServerView,
		input: { body: string; title?: string } & SitePreviewInput
	): Promise<{ html: string }> {
		const site = await this.requireSite(server);
		const hostname = siteHostname(site.label, this.settings.zone);
		return {
			html: await this.renderDocument({
				body: input.body,
				host: hostname,
				pageTitle: input.title ?? site.title,
				preview: true,
				server,
				site,
				slug: null,
			}),
		};
	}
}
