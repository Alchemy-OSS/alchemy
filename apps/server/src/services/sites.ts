import {
	isReservedSubdomain,
	isValidSubdomainSyntax,
	type SubdomainAvailability,
} from "@alchemy/shared/domains";
import {
	type CreateSiteInput,
	SITE_DEFAULT_ACCENT,
	SITE_HOME_SLUG,
	type SiteDto,
	type SiteResponse,
	siteHostname,
	type UpdateSiteInput,
	WEBSITE_ADDON_ID,
} from "@alchemy/shared/sites";

import { ApiHttpError, conflict } from "../lib/errors";
import { siteLimitsDto } from "./site-limits";
import { siteServerProblem } from "./sites-checks";
import { SiteHosts } from "./sites-hosts";
import type {
	SiteActor,
	SitePatch,
	SiteRecord,
	SiteRepo,
	SiteServerView,
} from "./sites-repo";
import { SiteDuplicateError } from "./sites-repo";

/**
 * Community websites (add-on `website`): everything the API routes and the
 * public sites process do with a site. All storage goes through
 * {@link SiteRepo} (MongoDB in production, a map in tests) and the public
 * file store, so the rules here are tested without a database.
 */

const STARTER_PAGE = `# Welcome

:::server-status

:::how-to-join

This is your community website. Write your rules, news and anything else players should know. You can edit this page in the panel.
`;

/** The whole site service: the site itself on top of its hosts, files and pages. */
export class SiteService extends SiteHosts {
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
		input: {
			label: string;
			payWith?: CreateSiteInput["payWith"];
			title: string;
		},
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
				"The website add-on is not offered on this platform",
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

	protected async removeSite(site: SiteRecord): Promise<void> {
		await this.store(site.serverId).deleteAll();
		await this.repo.deleteSite(site.id);
		await this.billing.stop({ serverId: site.serverId });
	}
}
