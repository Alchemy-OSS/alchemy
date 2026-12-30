/**
 * The sections of the Settings tab: their order in the index, the words the
 * "Find a setting" box matches, deep links (`/settings#members`) and which
 * section counts as "in view" while the page scrolls.
 */
export interface SettingsSection {
	/** Element id and URL hash, e.g. "variables" in `/settings#variables`. */
	id: string;
	/** Extra words the search matches besides the label. */
	keywords: string;
	label: string;
}

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
	{
		id: "access",
		keywords: "permissions leave membership shared transfer ownership owner",
		label: "Your access",
	},
	{
		id: "general",
		keywords: "name rename display server id",
		label: "General",
	},
	{
		id: "version",
		keywords:
			"software minecraft paper purpur fabric forge neoforge quilt vanilla update downgrade java runtime steam beta branch game updates",
		label: "Version",
	},
	{
		id: "variables",
		keywords: "startup environment env config options",
		label: "Startup variables",
	},
	{
		id: "address",
		keywords: "subdomain domain custom dns cname txt srv hostname ip",
		label: "Address",
	},
	{
		id: "ports",
		keywords:
			"extra port firewall tcp udp open close player access private voice chat map geyser bedrock",
		label: "Extra ports",
	},
	{
		id: "status-page",
		keywords: "public status badge embed share wake player names",
		label: "Status page",
	},
	{
		id: "sleep",
		keywords:
			"sleep idle auto wake empty nobody online minutes hibernate link friends share",
		label: "Auto-sleep",
	},
	{
		id: "notifications",
		keywords:
			"alerts discord slack webhook email channel crash backup disk not responding frozen hung stuck restart",
		label: "Notifications",
	},
	{
		id: "sftp",
		keywords: "ftp file transfer filezilla winscp host key password upload",
		label: "SFTP",
	},
	{
		id: "plan",
		keywords: "upgrade resize memory storage cpu price",
		label: "Plan",
	},
	{
		id: "static-ip",
		keywords:
			"add-on addons extras static ip address fixed never changes wake on join connect",
		label: "Add-ons",
	},
	{
		id: "billing",
		keywords: "invoice payment subscription card renews ends cancel",
		label: "Billing",
	},
	{
		id: "members",
		keywords:
			"invite team staff roles permissions users access revoke resend transfer ownership owner",
		label: "Members",
	},
	{
		id: "danger",
		keywords: "delete remove reinstall wipe reset",
		label: "Danger zone",
	},
];

/** Older or guessable hashes that should still land on the right section. */
const HASH_ALIASES: Record<string, string> = {
	"danger-zone": "danger",
	domain: "address",
	domains: "address",
	hibernate: "sleep",
	"public-status": "status-page",
	status: "status-page",
	subdomain: "address",
	team: "members",
};

/**
 * The section a URL hash points at ("#members" gives "members"), or null
 * when the hash is empty or names nothing on this page.
 */
export function sectionIdFromHash(
	hash: string,
	sections: readonly SettingsSection[] = SETTINGS_SECTIONS
): string | null {
	const raw = hash.startsWith("#") ? hash.slice(1) : hash;
	let decoded = raw;
	try {
		decoded = decodeURIComponent(raw);
	} catch {
		// A malformed escape: fall back to the raw text.
	}
	const id = decoded.trim().toLowerCase();
	if (!id) {
		return null;
	}
	const target = HASH_ALIASES[id] ?? id;
	return sections.some((section) => section.id === target) ? target : null;
}

const WORD_BREAK = /\s+/;

/** Lowercase words of a search, e.g. "  Max  Players " gives ["max", "players"]. */
export function searchTokens(query: string): string[] {
	const trimmed = query.trim().toLowerCase();
	return trimmed ? trimmed.split(WORD_BREAK) : [];
}

/** Whether every word of the search appears somewhere in `haystack`. */
export function matchesTokens(
	haystack: string,
	tokens: readonly string[]
): boolean {
	const lower = haystack.toLowerCase();
	return tokens.every((token) => lower.includes(token));
}

/**
 * Sections that the search keeps on screen. `terms` holds what each section
 * shows that is not in its fixed keywords: variable names, port names,
 * channel names and so on. An empty search keeps everything.
 */
export function matchSections(
	query: string,
	sections: readonly SettingsSection[],
	terms: Readonly<Record<string, readonly string[]>> = {}
): Set<string> {
	const tokens = searchTokens(query);
	const matched = new Set<string>();
	for (const section of sections) {
		if (tokens.length === 0) {
			matched.add(section.id);
			continue;
		}
		const haystack = [
			section.label,
			section.keywords,
			...(terms[section.id] ?? []),
		].join(" ");
		if (matchesTokens(haystack, tokens)) {
			matched.add(section.id);
		}
	}
	return matched;
}

/**
 * Whether the search names the section itself (its label or keywords) and
 * not just one row inside it. A card then shows all of its rows.
 */
export function matchesSectionItself(
	query: string,
	section: SettingsSection | undefined
): boolean {
	const tokens = searchTokens(query);
	if (tokens.length === 0 || !section) {
		return true;
	}
	return matchesTokens(`${section.label} ${section.keywords}`, tokens);
}

export interface SectionPosition {
	id: string;
	/** Distance of the section's top edge from the top of the window. */
	top: number;
}

/**
 * The section "in view": the last one whose top has passed `line` (just
 * under the sticky header). Before the first section it is the first one,
 * and at the very end of the page it is the last one, which is often too
 * short to ever reach the line.
 */
export function activeSectionId(
	positions: readonly SectionPosition[],
	line: number,
	atPageEnd = false
): string | null {
	if (positions.length === 0) {
		return null;
	}
	if (atPageEnd) {
		return positions.at(-1)?.id ?? null;
	}
	let active = positions[0]?.id ?? null;
	for (const position of positions) {
		if (position.top <= line) {
			active = position.id;
		}
	}
	return active;
}

/** The section before or after `current` in the list, staying inside it. */
export function neighbourSectionId(
	ids: readonly string[],
	current: string | null,
	step: 1 | -1
): string | null {
	if (ids.length === 0) {
		return null;
	}
	const index = current ? ids.indexOf(current) : -1;
	if (index === -1) {
		return ids[0] ?? null;
	}
	const next = Math.min(ids.length - 1, Math.max(0, index + step));
	return ids[next] ?? null;
}
