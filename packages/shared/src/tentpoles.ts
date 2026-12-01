// Alchemy's copy of Renown's packages/game-data/src/tentpoles.ts (Renown is
// canonical; copy changes from there). Renown imports DAY_MS and isoDay from
// ./lib/calendar; they are inlined below, the rest is the same.
//
// Tentpoles: the big dated moments Renown and Alchemy promote each other
// around. One list, read by the Renown API (GET /api/renown/tentpoles), the
// Renown site, the plugin's chat adverts (through a generated config) and
// Alchemy (which fetches the API and keeps a bundled copy as a fallback).
//
// Pure data and pure functions, no imports at run time, so this file is the
// same in every worktree and app that copies it. Dates are UTC, inclusive,
// as YYYY-MM-DD. A null start means the date is not set yet: the entry is
// kept but never shown.
//
// TF2 event dates are APPROXIMATE: Valve announces each event's real dates
// shortly before it starts. Edit `start` and `end` here once they are known.

/** Where a promo can appear. */
export type XpromoSurface =
	// Renown, promoting Alchemy
	| "renown-play-card"
	| "renown-run-report"
	| "renown-footer"
	| "renown-banner"
	| "renown-chat"
	// Alchemy, promoting Renown
	| "alchemy-tf2-wizard"
	| "alchemy-tf2-panel"
	| "alchemy-dashboard-banner";

export const XPROMO_SURFACES: readonly XpromoSurface[] = [
	"renown-play-card",
	"renown-run-report",
	"renown-footer",
	"renown-banner",
	"renown-chat",
	"alchemy-tf2-wizard",
	"alchemy-tf2-panel",
	"alchemy-dashboard-banner",
];

/** Which product a tentpole belongs to, and so which app it promotes. */
export type TentpoleOwner = "renown" | "alchemy" | "tf2";

export interface Tentpole {
	/** Stable id, also the utm_campaign. Lowercase, digits and dashes. */
	id: string;
	owner: TentpoleOwner;
	/** UTC, inclusive. Null: date not set, never shown. */
	start: string | null;
	end: string | null;
	/** True when the dates are a guess (TF2 events before Valve's post). */
	approximate: boolean;
	/** Copy shown on Renown surfaces (promoting Alchemy). TF2 voice. */
	renown: TentpoleCopy | null;
	/** Copy shown on Alchemy surfaces (promoting Renown). */
	alchemy: TentpoleCopy | null;
}

export interface TentpoleCopy {
	headline: string;
	body: string;
	cta: string;
	/** Target without UTM tags; `xpromoUrl` adds them per surface. */
	url: string;
	surfaces: readonly XpromoSurface[];
}

export const RENOWN_SITE = "https://renown.tf";
export const ALCHEMY_SITE = "https://alchemy.titan.tf";

/** The always-on, quiet promo on each side, outside any tentpole. */
export const EVERGREEN_RENOWN_TO_ALCHEMY: TentpoleCopy = {
	body: "Run your own Mann vs. Machine server for your squad. It sleeps when nobody is on.",
	cta: "Host a server",
	headline: "Host your own TF2 server",
	surfaces: ["renown-play-card", "renown-run-report", "renown-footer", "renown-chat"],
	url: ALCHEMY_SITE,
};

export const EVERGREEN_ALCHEMY_TO_RENOWN: TentpoleCopy = {
	body: "Add Renown to your TF2 server: contracts, XP, seasons and records for every Mann vs. Machine run.",
	cta: "See Renown",
	headline: "Play MvM with progression on Renown",
	surfaces: ["alchemy-tf2-wizard", "alchemy-tf2-panel"],
	url: RENOWN_SITE,
};

const RENOWN_LOUD: readonly XpromoSurface[] = ["renown-banner", "renown-chat"];
const ALCHEMY_LOUD: readonly XpromoSurface[] = [
	"alchemy-dashboard-banner",
	"alchemy-tf2-wizard",
	"alchemy-tf2-panel",
];

/** The fixed tentpoles. Monthly season starts come from `seasonTentpoles`. */
export const TENTPOLES: readonly Tentpole[] = [
	{
		alchemy: {
			body: "Renown's Mann vs. Machine servers are open. Missions, Expeditions, contracts and a season pass, free to play.",
			cta: "Play on Renown",
			headline: "Renown is open",
			surfaces: ALCHEMY_LOUD,
			url: `${RENOWN_SITE}/play`,
		},
		approximate: false,
		// Set on the day RENOWN_PLAY goes to "open".
		end: null,
		id: "renown-opening-day",
		owner: "renown",
		renown: {
			body: "Opening week. Want a server for just your squad? Host one on Alchemy.",
			cta: "Host a server",
			headline: "Bring your own server",
			surfaces: RENOWN_LOUD,
			url: ALCHEMY_SITE,
		},
		start: null,
	},
	{
		alchemy: null,
		approximate: false,
		// Set when Alchemy leaves preview.
		end: null,
		id: "alchemy-launch",
		owner: "alchemy",
		renown: {
			body: "Alchemy is live: TF2 servers that start when your squad does and sleep when it leaves.",
			cta: "Try Alchemy",
			headline: "Alchemy has launched",
			surfaces: RENOWN_LOUD,
			url: ALCHEMY_SITE,
		},
		start: null,
	},
	{
		alchemy: {
			body: "Scream Fortress on Renown: spell drops, skeletons and seasonal contracts in Mann vs. Machine.",
			cta: "Play Scream Fortress",
			headline: "Scream Fortress is on",
			surfaces: ALCHEMY_LOUD,
			url: `${RENOWN_SITE}/play`,
		},
		approximate: true,
		end: "2027-11-07",
		id: "scream-fortress-2027",
		owner: "tf2",
		renown: {
			body: "Run a haunted server for your squad this Scream Fortress.",
			cta: "Host a server",
			headline: "Host your own Scream Fortress",
			surfaces: RENOWN_LOUD,
			url: ALCHEMY_SITE,
		},
		start: "2027-10-01",
	},
	{
		alchemy: {
			body: "Smissmas on Renown: winter contracts and a free pass track in Mann vs. Machine.",
			cta: "Play Smissmas",
			headline: "Smissmas is on",
			surfaces: ALCHEMY_LOUD,
			url: `${RENOWN_SITE}/play`,
		},
		approximate: true,
		end: "2027-01-07",
		id: "smissmas-2026",
		owner: "tf2",
		renown: {
			body: "Give your squad a server for Smissmas. Host one on Alchemy.",
			cta: "Host a server",
			headline: "A server for Smissmas",
			surfaces: RENOWN_LOUD,
			url: ALCHEMY_SITE,
		},
		start: "2026-12-01",
	},
	{
		alchemy: {
			body: "Summer on Renown: bonus events and new contracts in Mann vs. Machine.",
			cta: "Play on Renown",
			headline: "Summer on Renown",
			surfaces: ALCHEMY_LOUD,
			url: `${RENOWN_SITE}/play`,
		},
		approximate: true,
		end: "2027-09-30",
		id: "summer-2027",
		owner: "tf2",
		renown: {
			body: "Long summer nights need a server. Host one for your squad.",
			cta: "Host a server",
			headline: "Host your own summer server",
			surfaces: RENOWN_LOUD,
			url: ALCHEMY_SITE,
		},
		start: "2027-07-01",
	},
	{
		alchemy: {
			body: "Smissmas on Renown: winter contracts and a free pass track in Mann vs. Machine.",
			cta: "Play Smissmas",
			headline: "Smissmas is on",
			surfaces: ALCHEMY_LOUD,
			url: `${RENOWN_SITE}/play`,
		},
		approximate: true,
		end: "2028-01-07",
		id: "smissmas-2027",
		owner: "tf2",
		renown: {
			body: "Give your squad a server for Smissmas. Host one on Alchemy.",
			cta: "Host a server",
			headline: "A server for Smissmas",
			surfaces: RENOWN_LOUD,
			url: ALCHEMY_SITE,
		},
		start: "2027-12-01",
	},
];

/** The shape of a season this file needs; matches SeasonConfig in index.ts. */
export interface TentpoleSeason {
	id: string;
	label: string;
	number: number;
	startDate: string;
	endDate: string | null;
}

/** How many days a season start stays a tentpole. */
export const SEASON_TENTPOLE_DAYS = 7;

const DAY_MS = 86_400_000;

function isoDay(ms: number): string {
	return new Date(ms).toISOString().slice(0, 10);
}

/**
 * One tentpole for the first week of each season. Pass the current and
 * upcoming seasons (season-schedule.ts `resolveSeason` and `upcomingSeasons`).
 */
export function seasonTentpoles(seasons: readonly TentpoleSeason[]): Tentpole[] {
	return seasons.map((season) => {
		const startMs = Date.parse(`${season.startDate}T00:00:00Z`);
		const weekEnd = isoDay(startMs + (SEASON_TENTPOLE_DAYS - 1) * DAY_MS);
		const end = season.endDate && season.endDate < weekEnd ? season.endDate : weekEnd;
		return {
			alchemy: {
				body: `${season.label} has started on Renown: new contracts, a fresh pass and the records reset.`,
				cta: "Play the new season",
				headline: `${season.label} is live`,
				surfaces: ALCHEMY_LOUD,
				url: `${RENOWN_SITE}/play`,
			},
			approximate: false,
			end,
			id: `season-${season.number}-start`,
			owner: "renown" as const,
			renown: {
				body: "New season, new contracts. Host a server and run them with your squad.",
				cta: "Host a server",
				headline: `${season.label}: bring your own server`,
				surfaces: RENOWN_LOUD,
				url: ALCHEMY_SITE,
			},
			start: season.startDate,
		};
	});
}

/** True while `now` falls on a day from `start` to `end`, both inclusive. */
export function isTentpoleLive(tentpole: Tentpole, now: Date = new Date()): boolean {
	if (!(tentpole.start && tentpole.end)) {
		return false;
	}
	const today = isoDay(now.getTime());
	return tentpole.start <= today && today <= tentpole.end;
}

/** Which side's copy a surface shows. */
export function surfaceSide(surface: XpromoSurface): "renown" | "alchemy" {
	return surface.startsWith("renown-") ? "renown" : "alchemy";
}

export interface ResolvedPromo {
	/** The tentpole id, or "evergreen". Also the utm_campaign. */
	campaign: string;
	copy: TentpoleCopy;
	/** True during a tentpole: the louder treatment. */
	loud: boolean;
}

/**
 * What one surface shows now: the live tentpole that lists this surface
 * (earliest start wins), else the evergreen copy if the surface has one,
 * else null (a banner shows nothing outside a tentpole).
 */
export function promoFor(
	surface: XpromoSurface,
	tentpoles: readonly Tentpole[],
	now: Date = new Date()
): ResolvedPromo | null {
	const side = surfaceSide(surface);
	const live = tentpoles
		.filter((t) => isTentpoleLive(t, now) && t[side]?.surfaces.includes(surface))
		.sort((a, b) => (a.start ?? "").localeCompare(b.start ?? ""));
	const first = live[0];
	const copy = first?.[side];
	if (first && copy) {
		return { campaign: first.id, copy, loud: true };
	}
	const evergreen = side === "renown" ? EVERGREEN_RENOWN_TO_ALCHEMY : EVERGREEN_ALCHEMY_TO_RENOWN;
	if (evergreen.surfaces.includes(surface)) {
		return { campaign: "evergreen", copy: evergreen, loud: false };
	}
	return null;
}

/** The target URL with UTM tags: source is the app the click starts in. */
export function xpromoUrl(promo: ResolvedPromo, surface: XpromoSurface): string {
	const url = new URL(promo.copy.url);
	url.searchParams.set("utm_source", surfaceSide(surface));
	url.searchParams.set("utm_medium", surface);
	url.searchParams.set("utm_campaign", promo.campaign);
	return url.toString();
}

/** Ids a click may report: every fixed tentpole, season starts and evergreen. */
export function isKnownCampaign(id: string): boolean {
	return (
		id === "evergreen" ||
		TENTPOLES.some((t) => t.id === id) ||
		/^season-\d{1,4}-start$/.test(id)
	);
}
