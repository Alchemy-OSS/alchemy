import type { CustomDomainFields } from "@alchemy/db/models/game-server.model";
import type { ServerStatus } from "@alchemy/shared/api";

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
