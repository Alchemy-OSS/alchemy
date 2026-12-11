import { routes } from "./routes";

/**
 * The bottom tab bar of a panel on phones (below `md`): the operator panel
 * and the server panel. It takes the place of the app's bar
 * (lib/mobile-bar.ts) on those pages. A few sections get a place of their
 * own and the rest go into a "More" sheet, which also holds the account,
 * the theme and signing out. Everything here is plain data;
 * `components/panel-tab-bar.tsx` draws it.
 */

export interface PanelTabItem {
	active: boolean;
	href: string;
	/** Stable name, unique within a panel. */
	id: string;
	label: string;
}

/** Places in the bar, "More" included: five, as in the app's bar. */
export const PANEL_TAB_BAR_SLOTS = 5;

/** Fewest places a bar can have: one section and "More". */
const MIN_SLOTS = 2;

export interface PanelTabSplit<T extends PanelTabItem> {
	/** The sections with a place of their own, in the panel's order. */
	bar: T[];
	/** The sections in the "More" sheet, in the panel's order. */
	more: T[];
	/** The current page is one of the sections in "More". */
	moreActive: boolean;
}

/**
 * Splits a panel's sections between the bar and its "More" sheet. "More"
 * always takes the last place, so `slots - 1` sections fit. Sections named
 * in `primary` get those places first and the others fill what is left;
 * both lists keep the panel's own order.
 */
export function splitPanelTabs<T extends PanelTabItem>(
	tabs: readonly T[],
	{
		primary = [],
		slots = PANEL_TAB_BAR_SLOTS,
	}: { primary?: readonly string[]; slots?: number } = {}
): PanelTabSplit<T> {
	if (slots < MIN_SLOTS) {
		throw new Error(`A panel tab bar needs at least ${MIN_SLOTS} places`);
	}
	const room = slots - 1;
	const preferred = tabs.filter((tab) => primary.includes(tab.id));
	const others = tabs.filter((tab) => !primary.includes(tab.id));
	const chosen = new Set(
		[...preferred, ...others].slice(0, room).map((tab) => tab.id)
	);
	const bar = tabs.filter((tab) => chosen.has(tab.id));
	const more = tabs.filter((tab) => !chosen.has(tab.id));
	return { bar, more, moreActive: more.some((tab) => tab.active) };
}

function under(pathname: string, prefix: string): boolean {
	return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * The operator panel: the fleet and the price watch, the complimentary
 * server form when a cloud is set up for it, and the way back to the
 * servers. Fleet is current on `/admin` only, so it is not lit on the pages
 * below it.
 */
export function operatorTabItems(
	pathname: string,
	{ complimentary = false }: { complimentary?: boolean } = {}
): PanelTabItem[] {
	return [
		{
			active: pathname === routes.admin,
			href: routes.admin,
			id: "fleet",
			label: "Fleet",
		},
		{
			active: under(pathname, routes.adminPrices),
			href: routes.adminPrices,
			id: "prices",
			label: "Prices",
		},
		...(complimentary
			? [
					{
						active: under(pathname, routes.adminServers),
						href: routes.adminServers,
						id: "complimentary",
						label: "Comp server",
					},
				]
			: []),
		{
			active: false,
			href: routes.dashboard,
			id: "servers",
			label: "Servers",
		},
	];
}
