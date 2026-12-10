import { BRAND } from "@/lib/branding";

/**
 * The sections of the server panel, in the order the tab strip shows them,
 * and the helpers that move between them: "g then a letter" shortcuts and
 * switching to another server without losing the section you are on.
 */
export interface PanelSection {
	/** Second key of the "g then <key>" shortcut. */
	key: string;
	label: string;
	/** Folded under "More" on narrow screens, where the strip has no room. */
	more: boolean;
	/** URL segment after `/servers/<id>`; "" is the Overview. */
	segment: string;
}

export const PANEL_SECTIONS: readonly PanelSection[] = [
	{ key: "o", label: "Overview", more: false, segment: "" },
	{ key: "c", label: "Console", more: false, segment: "console" },
	{ key: "f", label: "Files", more: false, segment: "files" },
	{ key: "p", label: "Players", more: false, segment: "players" },
	{ key: "m", label: "Mods", more: false, segment: "mods" },
	{ key: "w", label: "Worlds", more: true, segment: "worlds" },
	{ key: "b", label: "Backups", more: false, segment: "backups" },
	{ key: "t", label: "Schedules", more: true, segment: "schedules" },
	{ key: "a", label: "Activity", more: true, segment: "activity" },
	{ key: "i", label: `Ask ${BRAND.name}`, more: true, segment: "assistant" },
	{ key: "d", label: "Add-ons", more: true, segment: "addons" },
	{ key: "s", label: "Settings", more: false, segment: "settings" },
];

/** First key of every section shortcut. */
export const GO_KEY = "g";

/** How long after "g" the second key still counts. */
export const GO_TIMEOUT_MS = 1200;

export function sectionHref(basePath: string, segment: string): string {
	return segment ? `${basePath}/${segment}` : basePath;
}

/** A section as a link of the panel's navigation, the strip or the phone bar. */
export interface SectionTab {
	active: boolean;
	href: string;
	/** The segment, or "overview" for the Overview (whose segment is ""). */
	id: string;
	label: string;
	more: boolean;
	segment: string;
}

/**
 * The links for `sections` on the server at `basePath`. A section is current
 * on its own page and the pages below it; the Overview only on its own.
 */
export function sectionTabs(
	sections: readonly PanelSection[],
	basePath: string,
	pathname: string
): SectionTab[] {
	return sections.map((section) => {
		const href = sectionHref(basePath, section.segment);
		const active = section.segment
			? pathname === href || pathname.startsWith(`${href}/`)
			: pathname === basePath;
		return {
			active,
			href,
			id: section.segment || "overview",
			label: section.label,
			more: section.more,
			segment: section.segment,
		};
	});
}

/**
 * The sections that keep a place in the phone's bottom bar, when the
 * visitor may open them: the server at a glance, its console, its files and
 * its settings. Ids as in `sectionTabs`.
 */
export const PHONE_BAR_SECTIONS: readonly string[] = [
	"overview",
	"console",
	"files",
	"settings",
];

/** The section a "g then <key>" shortcut points at, if any. */
export function sectionForKey(key: string): PanelSection | null {
	const lower = key.toLowerCase();
	return PANEL_SECTIONS.find((section) => section.key === lower) ?? null;
}

/** The section segment of a panel URL ("" on the Overview or outside it). */
export function segmentOf(pathname: string, basePath: string): string {
	if (!pathname.startsWith(`${basePath}/`)) {
		return "";
	}
	const [segment = ""] = pathname.slice(basePath.length + 1).split("/");
	return PANEL_SECTIONS.some((section) => section.segment === segment)
		? segment
		: "";
}

/**
 * Where "switch to another server" lands: the same section of that server,
 * so going from one console to the next takes one step. Deeper state, such
 * as an open file, belongs to the first server and is dropped.
 */
export function switchServerHref(
	pathname: string,
	fromId: string,
	toId: string
): string {
	const segment = segmentOf(pathname, `/servers/${fromId}`);
	return sectionHref(`/servers/${toId}`, segment);
}

/**
 * Whether a key press belongs to something the user is typing in: a field,
 * the code editor or the terminal. Single-letter shortcuts stay out of it.
 */
export function isTypingTarget(
	target: {
		closest?: (selector: string) => unknown;
		isContentEditable?: boolean;
		tagName?: string;
	} | null
): boolean {
	if (!target) {
		return false;
	}
	const tag = target.tagName?.toUpperCase();
	if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
		return true;
	}
	if (target.isContentEditable) {
		return true;
	}
	return Boolean(
		target.closest?.(
			'[contenteditable="true"], [role="textbox"], [role="dialog"], [role="alertdialog"], [role="menu"], .xterm, .monaco-editor'
		)
	);
}

/** Smallest console the layout ever gives, in pixels (18rem). */
export const CONSOLE_MIN_HEIGHT = 288;

/**
 * Where the console card rests once the tab strip is stuck to the top of the
 * window: the strip (44px) and the gap under it (16px). No site header sits
 * above server pages (the app sidebar and the phone bar replace it).
 */
export const CONSOLE_STUCK_TOP = 60;

/** Space under the console card: the panel shell's bottom padding (pb-6). */
export const CONSOLE_BOTTOM_GAP = 24;

/**
 * Height of the console output so that the whole console, command box
 * included, ends at the bottom of the window.
 *
 * `top` is where the console card starts on the page, `chrome` is the height
 * of the card around the output (toolbar, quick commands, command box) and
 * `stickyTop` is where the card rests once the tab strip is stuck. When the
 * page above the card leaves too little room, the card is sized to fill the
 * window from the stuck position instead, one short scroll away.
 */
export function consoleFillHeight({
	chrome,
	gap = 16,
	stickyTop,
	top,
	viewport,
}: {
	chrome: number;
	gap?: number;
	stickyTop: number;
	top: number;
	viewport: number;
}): number {
	const fromTop = viewport - top - chrome - gap;
	const fromSticky = viewport - stickyTop - chrome - gap;
	const roomy = fromTop >= viewport * 0.4;
	return Math.max(CONSOLE_MIN_HEIGHT, Math.round(roomy ? fromTop : fromSticky));
}
