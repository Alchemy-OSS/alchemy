import { randomBytes } from "node:crypto";

import type { CustomDomainFields } from "@alchemy/db/models/game-server.model";
import type { ServerStatus } from "@alchemy/shared/api";
import {
	type CustomDomainDto,
	CustomDomainHostSchema,
	type CustomDomainStatus,
	DOMAIN_VERIFY_TOKEN_BYTES,
	isInsideZone,
	isReservedSubdomain,
	isValidSubdomainSyntax,
	type SubdomainAvailability,
	txtRecordsMatch,
	verificationRecordName,
	verificationRecordValue,
} from "@alchemy/shared/domains";
import {
	type CreateSiteInput,
	type CreateSitePageInput,
	isValidPageSlug,
	type ReorderSitePagesInput,
	SITE_DEFAULT_ACCENT,
	SITE_HOME_SLUG,
	type SiteDto,
	type SiteFileDto,
	type SiteFilesResponse,
	type SitePageDto,
	type SitePageSummaryDto,
	type SitePreviewInput,
	type SiteResponse,
	type SiteUnavailableReason,
	type SiteUsageDto,
	safeSiteFileName,
	siteFileDelivery,
	siteFilePath,
	siteHostname,
	sitePagePath,
	slugFromTitle,
	type UpdateSiteInput,
	type UpdateSitePageInput,
	WEBSITE_ADDON_ID,
} from "@alchemy/shared/sites";

import { ApiHttpError, badRequest, conflict, notFound } from "../lib/errors";
import type { SitesSettings } from "../sites/config";
import { renderSiteDocument, reportHref } from "../sites/document";
import { renderPage, type SiteBlockContext } from "../sites/markdown";
import type { DomainResolver } from "./domains";
import type {
	ByteRange,
	PublicFileBody,
	PublicFileDriver,
	PublicFileStore,
} from "./public-files/types";
import { type SiteLimits, siteLimits, siteLimitsDto } from "./site-limits";
import type { SitesBilling } from "./sites-billing";

/**
 * Community websites (add-on `website`): everything the API routes and the
 * public sites process do with a site. All storage goes through
 * {@link SiteRepo} (MongoDB in production, a map in tests) and the public
 * file store, so the rules here are tested without a database.
 */

export interface SiteRecord {
	accent: string;
	createdAt: Date;
	customDomains: CustomDomainFields[];
	id: string;
	label: string;
	payWith: string;
	published: boolean;
	serverId: string;
	tagline: string;
	takedown: { at: Date; by: string; reason: string | null } | null;
	title: string;
	updatedAt: Date;
	userId: string;
}

export interface SitePageRecord {
	body: string;
	id: string;
	inNav: boolean;
	order: number;
	siteId: string;
	slug: string;
	title: string;
	updatedAt: Date;
}

export interface SiteFileRecord {
	createdAt: Date;
	id: string;
	name: string;
	siteId: string;
	sizeBytes: number;
}

/** A unique rule of the store was broken (label, server, page slug). */
export class SiteDuplicateError extends Error {
	constructor() {
		super("Duplicate site record");
		this.name = "SiteDuplicateError";
	}
}

export type SitePatch = Partial<
	Pick<
		SiteRecord,
		| "accent"
		| "customDomains"
		| "label"
		| "published"
		| "tagline"
		| "takedown"
		| "title"
	>
>;
export type SitePagePatch = Partial<
	Pick<SitePageRecord, "body" | "inNav" | "order" | "slug" | "title">
>;

export interface SiteRepo {
	deleteFile: (siteId: string, fileId: string) => Promise<void>;
	deletePage: (siteId: string, pageId: string) => Promise<void>;
	/** Removes the site with its pages and file records. */
	deleteSite: (siteId: string) => Promise<void>;
	findFile: (siteId: string, fileId: string) => Promise<SiteFileRecord | null>;
	findFileByName: (
		siteId: string,
		name: string
	) => Promise<SiteFileRecord | null>;
	findPage: (siteId: string, pageId: string) => Promise<SitePageRecord | null>;
	findPageBySlug: (
		siteId: string,
		slug: string
	) => Promise<SitePageRecord | null>;
	findSiteByLabel: (label: string) => Promise<SiteRecord | null>;
	findSiteByServer: (serverId: string) => Promise<SiteRecord | null>;
	/** The site that holds `host` with status `verified`. */
	findSiteByVerifiedDomain: (host: string) => Promise<SiteRecord | null>;
	/** Throws {@link SiteDuplicateError} when the slug is taken. */
	insertPage: (
		page: Omit<SitePageRecord, "id" | "updatedAt"> & { serverId: string }
	) => Promise<SitePageRecord>;
	/** Throws {@link SiteDuplicateError} when the label or the server is taken. */
	insertSite: (
		site: Omit<SiteRecord, "createdAt" | "id" | "updatedAt">
	) => Promise<SiteRecord>;
	/** Oldest first. */
	listFiles: (siteId: string) => Promise<SiteFileRecord[]>;
	/** In navigation order. */
	listPages: (siteId: string) => Promise<SitePageRecord[]>;
	/** Throws {@link SiteDuplicateError} when the slug is taken. */
	updatePage: (
		siteId: string,
		pageId: string,
		patch: SitePagePatch
	) => Promise<SitePageRecord | null>;
	/** Throws {@link SiteDuplicateError} when the label is taken. */
	updateSite: (siteId: string, patch: SitePatch) => Promise<SiteRecord | null>;
	/** Creates the file record or updates the size of the one with that name. */
	upsertFile: (file: {
		name: string;
		serverId: string;
		siteId: string;
		sizeBytes: number;
		uploadedBy: string | null;
	}) => Promise<SiteFileRecord>;
}

/** What the site code reads of a game server. Built by {@link SiteServerLookup} or the routes. */
export interface SiteServerView {
	/** Address players connect to; null when the server has none yet. */
	address: string | null;
	autoWake: boolean;
	gameName: string;
	id: string;
	name: string;
	powerState: string | null;
	status: ServerStatus;
	suspendedAt: Date | null;
	/** The server is on a trial, not a paid plan. */
	trialActive: boolean;
}

export type SiteServerLookup = (
	serverId: string
) => Promise<SiteServerView | null>;

export interface SiteActivity {
	message: string;
	metadata?: Record<string, unknown>;
	serverId: string;
	type: string;
	userId?: string | null;
}

export interface SiteActor {
	userId: string;
}

/** Server statuses whose site is shown. Unpaid, suspended and deleted servers have none. */
const LIVE_SERVER_STATUSES: ReadonlySet<ServerStatus> = new Set<ServerStatus>([
	"queued",
	"provisioning",
	"installing",
	"active",
	"hibernating",
	"hibernated",
	"waking",
	"unreachable",
	"error",
]);

/** Why a server cannot have (or show) a site; null when it can. */
export function siteServerProblem(
	server: Pick<SiteServerView, "status" | "suspendedAt" | "trialActive">
): Exclude<SiteUnavailableReason, "not_configured"> | null {
	if (server.trialActive) {
		return "plan_required";
	}
	if (!LIVE_SERVER_STATUSES.has(server.status) || server.suspendedAt) {
		return "server_inactive";
	}
	return null;
}

/** What visitors are told about the game server. */
export function serverState(
	server: Pick<SiteServerView, "powerState" | "status">
): SiteBlockContext["server"]["state"] {
	if (server.status === "hibernated" || server.status === "hibernating") {
		return "asleep";
	}
	if (server.status === "active" && server.powerState === "running") {
		return "online";
	}
	if (
		server.status === "waking" ||
		(server.status === "active" &&
			(server.powerState === "starting" || server.powerState === "installing"))
	) {
		return "starting";
	}
	return "offline";
}

const HOST_PORT = /:\d{1,5}$/;
const HOST_CHARS = /^[a-z0-9.-]{1,253}$/;
const TRAILING_DOT = /\.$/;

/**
 * The host of a request's `Host` header: lowercase, without a port or a
 * trailing dot. Null for anything that is not a plain host name.
 */
export function normalizeHostHeader(
	raw: string | null | undefined
): string | null {
	if (!raw) {
		return null;
	}
	const host = raw
		.trim()
		.toLowerCase()
		.replace(HOST_PORT, "")
		.replace(TRAILING_DOT, "");
	return HOST_CHARS.test(host) ? host : null;
}

const DNS_MISSING = new Set(["ENOTFOUND", "ENODATA", "NXDOMAIN"]);

function dnsProblem(error: unknown, kind: string): string {
	const code = (error as { code?: unknown } | null)?.code;
	return typeof code === "string" && DNS_MISSING.has(code)
		? `No ${kind} record found yet`
		: `The ${kind} lookup failed, try again in a minute`;
}

const lowerNoDot = (name: string): string =>
	name.toLowerCase().replace(TRAILING_DOT, "");

/**
 * Check a site's custom domain. The TXT record proves the customer owns
 * the domain; the host must then point at the site: a CNAME to the site's
 * platform address, or the same address as it (for DNS providers that
 * flatten the CNAME on a bare domain).
 */
export async function checkSiteDomain(
	resolver: DomainResolver,
	target: string,
	domain: Pick<CustomDomainFields, "host" | "verifyToken">
): Promise<{ error: string | null; status: CustomDomainStatus }> {
	let txt: string[][] = [];
	try {
		txt = await resolver.resolveTxt(verificationRecordName(domain.host));
	} catch (error) {
		return { error: dnsProblem(error, "TXT"), status: "pending" };
	}
	if (!txtRecordsMatch(txt, domain.verifyToken)) {
		return {
			error: "The TXT record does not contain the verification value yet",
			status: "pending",
		};
	}
	try {
		const cnames = await resolver.resolveCname(domain.host);
		if (cnames.some((name) => lowerNoDot(name) === target)) {
			return { error: null, status: "verified" };
		}
	} catch {
		// No CNAME: the same address as the site is fine too.
	}
	try {
		const [own, site] = await Promise.all([
			resolver.resolve4(domain.host),
			resolver.resolve4(target),
		]);
		if (own.some((address) => site.includes(address))) {
			return { error: null, status: "verified" };
		}
	} catch {
		// Falls through to the guidance below.
	}
	return {
		error: `${domain.host} must be a CNAME to ${target}`,
		status: "misconfigured",
	};
}

const STARTER_PAGE = `# Welcome

:::server-status

:::how-to-join

This is your community website. Write your rules, news and anything else players should know. You can edit this page in the panel.
`;

const iso = (date: Date | null | undefined): string | null =>
	date ? new Date(date).toISOString() : null;

export interface SiteServiceOptions {
	/** Writes an activity entry; the default writes nothing (tests, the sites process). */
	activity?: (entry: SiteActivity) => Promise<void>;
	billing: SitesBilling;
	driver: PublicFileDriver;
	limits?: () => SiteLimits;
	now?: () => Date;
	repo: SiteRepo;
	resolver: DomainResolver;
	servers: SiteServerLookup;
	settings: SitesSettings;
	/** Verification token of a new custom domain (replaced in tests). */
	token?: () => string;
}

export type ResolvedSite =
	| { state: "none" }
	| { state: "takedown" }
	| { server: SiteServerView; site: SiteRecord; state: "live" };

export class SiteService {
	readonly settings: SitesSettings;
	private readonly activity: (entry: SiteActivity) => Promise<void>;
	private readonly billing: SitesBilling;
	private readonly driver: PublicFileDriver;
	private readonly limits: () => SiteLimits;
	private readonly now: () => Date;
	private readonly repo: SiteRepo;
	private readonly resolver: DomainResolver;
	private readonly servers: SiteServerLookup;
	private readonly token: () => string;

	constructor(options: SiteServiceOptions) {
		this.settings = options.settings;
		this.activity = options.activity ?? (() => Promise.resolve());
		this.billing = options.billing;
		this.driver = options.driver;
		this.limits = options.limits ?? siteLimits;
		this.now = options.now ?? (() => new Date());
		this.repo = options.repo;
		this.resolver = options.resolver;
		this.servers = options.servers;
		this.token =
			options.token ??
			(() => randomBytes(DOMAIN_VERIFY_TOKEN_BYTES).toString("base64url"));
	}

	// -----------------------------------------------------------------------
	// Helpers
	// -----------------------------------------------------------------------

	/** The file store of a server's site. The tenant is made from the server id alone. */
	private store(serverId: string): PublicFileStore {
		return this.driver.forTenant(`sites/${serverId.toLowerCase()}`);
	}

	/** `https://<host>`; plain http with the sites port for `*.localhost` preview zones. */
	origin(host: string): string {
		const preview =
			this.settings.nodeEnv !== "production" &&
			(host === "localhost" || host.endsWith(".localhost"));
		return preview
			? `http://${host}:${this.settings.port}`
			: `https://${host}`;
	}

	private assertEnabled(): void {
		if (!this.settings.enabled) {
			throw conflict(
				"Websites are not set up on this platform",
				"sites_disabled"
			);
		}
	}

	private assertEligible(server: SiteServerView): void {
		const problem = siteServerProblem(server);
		if (problem === "plan_required") {
			throw conflict(
				"Upgrade this server to a paid plan to add a website",
				"plan_required"
			);
		}
		if (problem === "server_inactive") {
			throw conflict(
				"The server must be paid for and active before it can have a website",
				"server_inactive"
			);
		}
	}

	private async requireSite(server: SiteServerView): Promise<SiteRecord> {
		const site = await this.repo.findSiteByServer(server.id);
		if (!site) {
			throw conflict("This server has no website yet", "site_missing");
		}
		return site;
	}

	private async usage(siteId: string): Promise<SiteUsageDto> {
		const [files, pages] = await Promise.all([
			this.repo.listFiles(siteId),
			this.repo.listPages(siteId),
		]);
		return {
			files: files.length,
			pages: pages.length,
			totalBytes: files.reduce((sum, file) => sum + file.sizeBytes, 0),
		};
	}

	private domainDto(
		site: SiteRecord,
		domain: CustomDomainFields
	): CustomDomainDto {
		const target = siteHostname(site.label, this.settings.zone);
		return {
			createdAt: iso(domain.createdAt) ?? new Date(0).toISOString(),
			host: domain.host,
			lastCheckedAt: iso(domain.lastCheckedAt),
			lastError: domain.lastError ?? null,
			records: [
				{
					name: verificationRecordName(domain.host),
					type: "TXT",
					value: verificationRecordValue(domain.verifyToken),
				},
				...(target
					? [{ name: domain.host, type: "CNAME" as const, value: target }]
					: []),
			],
			status: domain.status,
			verifiedAt: iso(domain.verifiedAt),
		};
	}

	toDto(site: SiteRecord): SiteDto {
		const hostname = siteHostname(site.label, this.settings.zone);
		const verified = site.customDomains.find(
			(domain) => domain.status === "verified"
		);
		const host = verified?.host ?? hostname;
		return {
			accent: site.accent,
			createdAt: iso(site.createdAt) ?? new Date(0).toISOString(),
			domains: site.customDomains.map((domain) => this.domainDto(site, domain)),
			hostname,
			label: site.label,
			published: site.published,
			tagline: site.tagline,
			takedown: site.takedown
				? {
						at: iso(site.takedown.at) ?? new Date(0).toISOString(),
						reason: site.takedown.reason,
					}
				: null,
			title: site.title,
			updatedAt: iso(site.updatedAt) ?? new Date(0).toISOString(),
			url: host ? this.origin(host) : null,
		};
	}

	private pageSummary(page: SitePageRecord): SitePageSummaryDto {
		return {
			id: page.id,
			inNav: page.inNav,
			order: page.order,
			path: sitePagePath(page.slug),
			slug: page.slug,
			title: page.title,
			updatedAt: iso(page.updatedAt) ?? new Date(0).toISOString(),
		};
	}

	private pageDto(page: SitePageRecord): SitePageDto {
		return { ...this.pageSummary(page), body: page.body };
	}

	private fileDto(file: SiteFileRecord): SiteFileDto {
		return {
			createdAt: iso(file.createdAt) ?? new Date(0).toISOString(),
			id: file.id,
			kind: siteFileDelivery(file.name).kind,
			name: file.name,
			path: siteFilePath(file.name),
			sizeBytes: file.sizeBytes,
		};
	}

	// -----------------------------------------------------------------------
	// Site
	// -----------------------------------------------------------------------

	async overview(server: SiteServerView): Promise<SiteResponse> {
		const site = await this.repo.findSiteByServer(server.id);
		return {
			limits: siteLimitsDto(this.limits()),
			site: site ? this.toDto(site) : null,
			unavailable: this.settings.enabled
				? siteServerProblem(server)
				: "not_configured",
			usage: site
				? await this.usage(site.id)
				: { files: 0, pages: 0, totalBytes: 0 },
			zone: this.settings.zone,
		};
	}

	/** Whether an address label can be used by this server's site. */
	async labelAvailability(
		server: SiteServerView,
		rawLabel: string
	): Promise<SubdomainAvailability> {
		const label = rawLabel.trim().toLowerCase();
		const hostname = siteHostname(label, this.settings.zone);
		if (!isValidSubdomainSyntax(label)) {
			return { available: false, hostname, label, reason: "invalid" };
		}
		if (isReservedSubdomain(label)) {
			return { available: false, hostname, label, reason: "reserved" };
		}
		const holder = await this.repo.findSiteByLabel(label);
		return holder && holder.serverId !== server.id
			? { available: false, hostname, label, reason: "taken" }
			: { available: true, hostname, label, reason: null };
	}

	async create(
		server: SiteServerView,
		input: { label: string; payWith?: CreateSiteInput["payWith"]; title: string },
		actor: SiteActor
	): Promise<SiteDto> {
		this.assertEnabled();
		this.assertEligible(server);
		if (await this.repo.findSiteByServer(server.id)) {
			throw conflict("This server already has a website", "site_exists");
		}
		if (await this.repo.findSiteByLabel(input.label)) {
			throw conflict("That address is already taken", "label_taken");
		}
		const payWith = input.payWith ?? "plan";
		const billed = await this.billing.start({
			payWith,
			serverId: server.id,
			userId: actor.userId,
		});
		if (billed.status === "refused") {
			throw new ApiHttpError(402, billed.code, billed.message);
		}
		if (billed.status === "not_connected" && !this.settings.billingDisabled) {
			throw conflict(
				"The website add-on cannot be bought yet",
				"billing_not_connected"
			);
		}
		let site: SiteRecord;
		try {
			site = await this.repo.insertSite({
				accent: SITE_DEFAULT_ACCENT,
				customDomains: [],
				label: input.label,
				payWith,
				published: true,
				serverId: server.id,
				tagline: "",
				takedown: null,
				title: input.title,
				userId: actor.userId,
			});
		} catch (error) {
			await this.billing.stop({ serverId: server.id });
			if (error instanceof SiteDuplicateError) {
				throw conflict("That address is already taken", "label_taken");
			}
			throw error;
		}
		await this.repo.insertPage({
			body: STARTER_PAGE,
			inNav: true,
			order: 0,
			serverId: server.id,
			siteId: site.id,
			slug: SITE_HOME_SLUG,
			title: "Home",
		});
		await this.activity({
			message: `Website created at ${siteHostname(site.label, this.settings.zone) ?? site.label}`,
			metadata: { addon: WEBSITE_ADDON_ID, label: site.label, payWith },
			serverId: server.id,
			type: "site.created",
			userId: actor.userId,
		});
		return this.toDto(site);
	}

	async update(
		server: SiteServerView,
		input: {
			accent?: string;
			label?: string;
			published?: boolean;
			tagline?: string;
			title?: string;
		} & Partial<UpdateSiteInput>,
		actor: SiteActor
	): Promise<SiteDto> {
		const site = await this.requireSite(server);
		if (input.label !== undefined && input.label !== site.label) {
			const holder = await this.repo.findSiteByLabel(input.label);
			if (holder && holder.id !== site.id) {
				throw conflict("That address is already taken", "label_taken");
			}
		}
		const patch: SitePatch = {};
		for (const key of [
			"accent",
			"label",
			"published",
			"tagline",
			"title",
		] as const) {
			if (input[key] !== undefined && input[key] !== site[key]) {
				(patch as Record<string, unknown>)[key] = input[key];
			}
		}
		if (Object.keys(patch).length === 0) {
			return this.toDto(site);
		}
		let updated: SiteRecord | null;
		try {
			updated = await this.repo.updateSite(site.id, patch);
		} catch (error) {
			if (error instanceof SiteDuplicateError) {
				throw conflict("That address is already taken", "label_taken");
			}
			throw error;
		}
		await this.activity({
			message: "Website settings changed",
			metadata: { fields: Object.keys(patch) },
			serverId: server.id,
			type: "site.updated",
			userId: actor.userId,
		});
		return this.toDto(updated ?? site);
	}

	async remove(server: SiteServerView, actor: SiteActor): Promise<void> {
		const site = await this.requireSite(server);
		await this.removeSite(site);
		await this.activity({
			message: "Website deleted",
			metadata: { addon: WEBSITE_ADDON_ID, label: site.label },
			serverId: server.id,
			type: "site.deleted",
			userId: actor.userId,
		});
	}

	/** Remove the site of a server that is being deleted (no activity entry, no checks). */
	async removeForServer(serverId: string): Promise<boolean> {
		const site = await this.repo.findSiteByServer(serverId);
		if (!site) {
			return false;
		}
		await this.removeSite(site);
		return true;
	}

	private async removeSite(site: SiteRecord): Promise<void> {
		await this.store(site.serverId).deleteAll();
		await this.repo.deleteSite(site.id);
		await this.billing.stop({ serverId: site.serverId });
	}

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
	private async freeSlug(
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
		input: { body: string; inNav: boolean; slug?: string; title: string } & Pick<
			CreateSitePageInput,
			"title"
		>,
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

	// -----------------------------------------------------------------------
	// Custom domains
	// -----------------------------------------------------------------------

	async addDomain(
		server: SiteServerView,
		host: string,
		actor: SiteActor
	): Promise<CustomDomainDto> {
		const site = await this.requireSite(server);
		this.assertEnabled();
		const { gameDnsZone, zone } = this.settings;
		if (
			(zone && isInsideZone(host, zone)) ||
			(gameDnsZone && isInsideZone(host, gameDnsZone)) ||
			this.settings.platformHosts.some((own) => isInsideZone(host, own))
		) {
			throw badRequest("Use a domain of your own, like www.example.com");
		}
		const present = site.customDomains.find((domain) => domain.host === host);
		if (present) {
			return this.domainDto(site, present);
		}
		const { maxCustomDomains } = this.limits();
		if (site.customDomains.length >= maxCustomDomains) {
			throw conflict(
				`A website can have at most ${maxCustomDomains} custom domain${maxCustomDomains === 1 ? "" : "s"}`,
				"domain_limit"
			);
		}
		const domain: CustomDomainFields = {
			createdAt: this.now(),
			failures: 0,
			host,
			lastCheckedAt: null,
			lastError: null,
			status: "pending",
			verifiedAt: null,
			verifyToken: this.token(),
		};
		const updated =
			(await this.repo.updateSite(site.id, {
				customDomains: [...site.customDomains, domain],
			})) ?? site;
		await this.activity({
			message: `Website domain ${host} added`,
			metadata: { host },
			serverId: server.id,
			type: "site.domain_added",
			userId: actor.userId,
		});
		return this.domainDto(updated, domain);
	}

	/** Check a custom domain now and store the outcome. */
	async verifyDomain(
		server: SiteServerView,
		host: string
	): Promise<CustomDomainDto> {
		const site = await this.requireSite(server);
		const domain = site.customDomains.find((entry) => entry.host === host);
		if (!domain) {
			throw notFound("Domain not found");
		}
		const target = siteHostname(site.label, this.settings.zone);
		if (!target) {
			throw conflict(
				"Websites are not set up on this platform",
				"sites_disabled"
			);
		}
		const outcome = await checkSiteDomain(this.resolver, target, domain);
		if (outcome.status === "verified") {
			const holder = await this.repo.findSiteByVerifiedDomain(host);
			if (holder && holder.id !== site.id) {
				throw conflict(
					"That domain is already used by another website",
					"domain_taken"
				);
			}
		}
		const now = this.now();
		const next: CustomDomainFields = {
			...domain,
			failures: 0,
			lastCheckedAt: now,
			lastError: outcome.error,
			status: outcome.status,
			verifiedAt:
				outcome.status === "verified" ? (domain.verifiedAt ?? now) : null,
		};
		const updated =
			(await this.repo.updateSite(site.id, {
				customDomains: site.customDomains.map((entry) =>
					entry.host === host ? next : entry
				),
			})) ?? site;
		return this.domainDto(updated, next);
	}

	async removeDomain(
		server: SiteServerView,
		host: string,
		actor: SiteActor
	): Promise<void> {
		const site = await this.requireSite(server);
		if (!site.customDomains.some((domain) => domain.host === host)) {
			throw notFound("Domain not found");
		}
		await this.repo.updateSite(site.id, {
			customDomains: site.customDomains.filter(
				(domain) => domain.host !== host
			),
		});
		await this.activity({
			message: `Website domain ${host} removed`,
			metadata: { host },
			serverId: server.id,
			type: "site.domain_removed",
			userId: actor.userId,
		});
	}

	// -----------------------------------------------------------------------
	// Operator takedown
	// -----------------------------------------------------------------------

	async takedown(
		serverId: string,
		operator: string,
		reason: string | null
	): Promise<SiteDto> {
		const site = await this.repo.findSiteByServer(serverId);
		if (!site) {
			throw notFound("This server has no website");
		}
		if (site.takedown) {
			return this.toDto(site);
		}
		const updated =
			(await this.repo.updateSite(site.id, {
				takedown: { at: this.now(), by: operator, reason },
			})) ?? site;
		await this.activity({
			message: `Website taken offline by the platform operator${reason ? `: ${reason}` : ""}`,
			metadata: { operator, reason },
			serverId,
			type: "site.taken_down",
		});
		return this.toDto(updated);
	}

	async liftTakedown(serverId: string, operator: string): Promise<SiteDto> {
		const site = await this.repo.findSiteByServer(serverId);
		if (!site) {
			throw notFound("This server has no website");
		}
		if (!site.takedown) {
			throw conflict("The website is not taken offline", "invalid_state");
		}
		const updated =
			(await this.repo.updateSite(site.id, { takedown: null })) ?? site;
		await this.activity({
			message: "Website put back online by the platform operator",
			metadata: { operator },
			serverId,
			type: "site.takedown_lifted",
		});
		return this.toDto(updated);
	}

	// -----------------------------------------------------------------------
	// Public side (sites process)
	// -----------------------------------------------------------------------

	/**
	 * The site a visitor's host name belongs to. Everything that is not a
	 * live site gives the same `none`: unknown names, sites that are
	 * switched off, and sites of servers that are deleted, suspended, not
	 * paid for or on a trial.
	 */
	async resolveHost(rawHost: string | null | undefined): Promise<ResolvedSite> {
		const host = normalizeHostHeader(rawHost);
		const { zone } = this.settings;
		if (!(host && zone && this.settings.enabled)) {
			return { state: "none" };
		}
		let site: SiteRecord | null = null;
		if (host.endsWith(`.${zone}`)) {
			const label = host.slice(0, -(zone.length + 1));
			site = isValidSubdomainSyntax(label)
				? await this.repo.findSiteByLabel(label)
				: null;
		} else if (CustomDomainHostSchema.safeParse(host).success) {
			site = await this.repo.findSiteByVerifiedDomain(host);
		}
		if (!site?.published) {
			return { state: "none" };
		}
		const server = await this.servers(site.serverId);
		if (!server || siteServerProblem(server)) {
			return { state: "none" };
		}
		return site.takedown
			? { state: "takedown" }
			: { server, site, state: "live" };
	}

	/**
	 * Whether the edge proxy may get a certificate for `domain`: only for a
	 * verified custom domain of a site that is live right now.
	 */
	async tlsAllowed(domain: string | null | undefined): Promise<boolean> {
		const parsed = CustomDomainHostSchema.safeParse(domain ?? "");
		const { zone } = this.settings;
		if (!(parsed.success && zone) || isInsideZone(parsed.data, zone)) {
			return false;
		}
		const resolved = await this.resolveHost(parsed.data);
		return resolved.state === "live";
	}
}
