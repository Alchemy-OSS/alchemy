import type { CustomDomainFields } from "@alchemy/db/models/game-server.model";
import {
	type CustomDomainDto,
	CustomDomainHostSchema,
	isInsideZone,
	isValidSubdomainSyntax,
} from "@alchemy/shared/domains";
import { type SiteDto, siteHostname } from "@alchemy/shared/sites";

import { badRequest, conflict, notFound } from "../lib/errors";
import {
	checkSiteDomain,
	normalizeHostHeader,
	siteServerProblem,
} from "./sites-checks";
import type { ResolvedSite } from "./sites-core";
import { SiteFiles } from "./sites-files";
import type { SiteActor, SiteRecord, SiteServerView } from "./sites-repo";

/** Hosts of a site: custom domains, operator takedowns and resolving a visitor's host. */
export class SiteHosts extends SiteFiles {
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
		const present = site.customDomains.find((entry) => entry.host === host);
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
