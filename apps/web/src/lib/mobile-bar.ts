import { routes } from "./routes";

/**
 * The bottom bar that replaces the header on phones (below `md`). Everything
 * here is plain data: which bar a page gets, which items it shows and which
 * one is the current page. `components/mobile-bar.tsx` draws it.
 */

/**
 * Height of the bar, safe area included. Set on `<html>` only while the bar
 * shows (below `md`, see packages/ui/src/styles/globals.css), so
 * `var(--mobile-bar-height, 0px)` is right at every width: use it to lift
 * anything that is fixed or stuck to the bottom edge.
 */
export const MOBILE_BAR_HEIGHT_VAR = "--mobile-bar-height";

/**
 * Which bar a page gets: the destinations of the signed-in app or the public
 * site. A panel with sections of its own (the operator panel, a server
 * panel) shows its tab bar in this bar's place (lib/panel-tab-bar.ts); its
 * "More" sheet is the app's.
 */
export type MobileBarMode = "app" | "public";

export interface MobileBarItem {
	active: boolean;
	/**
	 * The main button of the bar: drawn in the centre as a raised, filled
	 * circle, like the Home button of the bar on jiaweing.com. At most one per
	 * bar, and the lists put it in the middle.
	 */
	emphasis?: boolean;
	/** Missing on an item that opens a sheet or the command palette. */
	href?: string;
	/** Stable name; the component picks the icon and the action by it. */
	id: string;
	label: string;
}

/** Pages that only exist signed in. */
const APP_PREFIXES = [
	"/dashboard",
	"/servers",
	"/deploy",
	"/account",
	"/settings",
	"/admin",
	"/success",
] as const;

/** Pages that are open to everyone and part of the app once signed in. */
const SHARED_PREFIXES = ["/support"] as const;

const AUTH_PREFIXES = [
	"/login",
	"/signup",
	"/sign-in",
	"/forgot-password",
	"/reset-password",
] as const;

/** Pages of the app that are reached through the "More" sheet. */
const APP_MORE_PREFIXES = [
	"/account",
	"/settings",
	"/admin",
	"/support",
] as const;

function under(pathname: string, prefix: string): boolean {
	return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function underAny(pathname: string, prefixes: readonly string[]): boolean {
	return prefixes.some((prefix) => under(pathname, prefix));
}

/**
 * The bar for a page; from `md` up, the sidebar or the site header.
 * `signedIn` is true once the session is confirmed, so false also stands for
 * a check that is still pending or has failed. Pages that need an account do
 * not ask: they send a visitor without one to sign in themselves, and the
 * swap to the site header moved the whole page (#130).
 */
export function mobileBarMode(
	pathname: string,
	signedIn: boolean
): MobileBarMode {
	if (underAny(pathname, APP_PREFIXES)) {
		return "app";
	}
	return signedIn && underAny(pathname, SHARED_PREFIXES) ? "app" : "public";
}

/**
 * Servers, Jump to, New server, Docs and More: the signed-in app. New server
 * is the main button, in the centre. "Jump to" opens the command palette and
 * "More" a sheet with the account, support, the theme and signing out. Docs
 * is left out when there is no docs site.
 */
export function appBarItems(
	pathname: string,
	{ docsUrl }: { docsUrl: string | null }
): MobileBarItem[] {
	const items: MobileBarItem[] = [
		{
			active: under(pathname, "/dashboard") || under(pathname, "/servers"),
			href: routes.dashboard,
			id: "servers",
			label: "Servers",
		},
		{ active: false, id: "jump", label: "Jump to" },
		{
			active: under(pathname, "/deploy") || under(pathname, "/success"),
			emphasis: true,
			href: routes.deploy(),
			id: "deploy",
			label: "New server",
		},
	];
	if (docsUrl) {
		items.push({ active: false, href: docsUrl, id: "docs", label: "Docs" });
	}
	items.push({
		active: underAny(pathname, APP_MORE_PREFIXES),
		id: "more",
		label: "More",
	});
	return items;
}

/**
 * Home, Games, Deploy, Pricing and More: the public site. Deploy is the main
 * button, a plus in the centre, signed in or not. Signing in, the dashboard,
 * the docs, support, GitHub and the theme are under "More".
 */
export function publicBarItems(
	pathname: string,
	{ signedIn }: { signedIn: boolean }
): MobileBarItem[] {
	return [
		{ active: pathname === "/", href: routes.home, id: "home", label: "Home" },
		{ active: under(pathname, "/games"), id: "games", label: "Games" },
		{
			active: under(pathname, "/deploy"),
			emphasis: true,
			href: routes.deploy(),
			id: "deploy",
			// The same plus for everyone; signed in, the dashboard is in "More".
			label: signedIn ? "New server" : "Deploy",
		},
		{
			active: under(pathname, "/pricing"),
			href: routes.pricing,
			id: "pricing",
			label: "Pricing",
		},
		{
			active: underAny(pathname, [...AUTH_PREFIXES, "/support"]),
			id: "more",
			label: "More",
		},
	];
}

/**
 * Where "Sign in" in the "More" sheet leads: back to the page you were
 * reading once signed in, or null on a sign-in page (no link to itself).
 */
export function signInHref(pathname: string): string | null {
	if (underAny(pathname, AUTH_PREFIXES)) {
		return null;
	}
	return routes.login(pathname === "/" ? undefined : pathname);
}
