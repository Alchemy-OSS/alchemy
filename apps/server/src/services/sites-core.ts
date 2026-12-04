import { randomBytes } from "node:crypto";

import type { CustomDomainFields } from "@alchemy/db/models/game-server.model";
import {
	type CustomDomainDto,
	DOMAIN_VERIFY_TOKEN_BYTES,
	verificationRecordName,
	verificationRecordValue,
} from "@alchemy/shared/domains";
import { siteFileDelivery, siteFilePath } from "@alchemy/shared/site-files";
import {
	type SiteDto,
	type SiteFileDto,
	type SitePageDto,
	type SitePageSummaryDto,
	type SiteUsageDto,
	siteHostname,
	sitePagePath,
} from "@alchemy/shared/sites";

import { conflict } from "../lib/errors";
import type { SitesSettings } from "../sites/config";
import type { DomainResolver } from "./domains";
import type { PublicFileDriver, PublicFileStore } from "./public-files/types";
import { type SiteLimits, siteLimits } from "./site-limits";
import type { SitesBilling } from "./sites-billing";
import { siteServerProblem } from "./sites-checks";
import type {
	SiteActivity,
	SiteFileRecord,
	SitePageRecord,
	SiteRecord,
	SiteRepo,
	SiteServerLookup,
	SiteServerView,
} from "./sites-repo";

/** Shared state and helpers of the site service layers (deps, stores, DTOs, checks). */

export const iso = (date: Date | null | undefined): string | null =>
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

export class SiteCore {
	readonly settings: SitesSettings;
	protected readonly activity: (entry: SiteActivity) => Promise<void>;
	protected readonly billing: SitesBilling;
	protected readonly driver: PublicFileDriver;
	protected readonly limits: () => SiteLimits;
	protected readonly now: () => Date;
	protected readonly repo: SiteRepo;
	protected readonly resolver: DomainResolver;
	protected readonly servers: SiteServerLookup;
	protected readonly token: () => string;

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
	protected store(serverId: string): PublicFileStore {
		return this.driver.forTenant(`sites/${serverId.toLowerCase()}`);
	}

	/** `https://<host>`; plain http with the sites port for `*.localhost` preview zones. */
	origin(host: string): string {
		const preview =
			this.settings.nodeEnv !== "production" &&
			(host === "localhost" || host.endsWith(".localhost"));
		return preview ? `http://${host}:${this.settings.port}` : `https://${host}`;
	}

	protected assertEnabled(): void {
		if (!this.settings.enabled) {
			throw conflict(
				"Websites are not set up on this platform",
				"sites_disabled"
			);
		}
	}

	protected assertEligible(server: SiteServerView): void {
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

	protected async requireSite(server: SiteServerView): Promise<SiteRecord> {
		const site = await this.repo.findSiteByServer(server.id);
		if (!site) {
			throw conflict("This server has no website yet", "site_missing");
		}
		return site;
	}

	protected async usage(siteId: string): Promise<SiteUsageDto> {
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

	protected domainDto(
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

	protected pageSummary(page: SitePageRecord): SitePageSummaryDto {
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

	protected pageDto(page: SitePageRecord): SitePageDto {
		return { ...this.pageSummary(page), body: page.body };
	}

	protected fileDto(file: SiteFileRecord): SiteFileDto {
		return {
			createdAt: iso(file.createdAt) ?? new Date(0).toISOString(),
			id: file.id,
			kind: siteFileDelivery(file.name).kind,
			name: file.name,
			path: siteFilePath(file.name),
			sizeBytes: file.sizeBytes,
		};
	}
}
