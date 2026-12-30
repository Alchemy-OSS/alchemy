import {
	FORGOT_PASSWORD_PATH,
	PASSWORD_RESET_PATH,
} from "@alchemy/shared/account-security";
import type { LegalDocumentId } from "@alchemy/shared/legal";
import type { Route } from "next";

/**
 * Route builders. Dynamic routes are cast to `Route` so `typedRoutes` stays
 * happy even for paths with query strings or routes owned by other modules.
 */
export const routes = {
	/** Add-ons of the whole account: priority support (add-ons wave). */
	accountAddons: "/account/addons" as Route,
	/** Personal API keys (v4 F3). */
	accountApiKeys: "/account/api-keys" as Route,
	/** Account audit log with CSV download (v6 L8). */
	accountAudit: "/account/audit" as Route,
	/** Data export and account deletion (v5 H7). */
	accountData: "/account/data" as Route,
	/** How the account likes things shown: its time zone. */
	accountPreferences: "/account/preferences" as Route,
	/** Two-factor authentication and sessions (v6 L8). */
	accountSecurity: "/account/security" as Route,
	/** SFTP password (v4 F9). */
	accountSftp: "/account/sftp" as Route,
	/** Credits wallet, not found until paying with credits is released. */
	accountWallet: "/account/wallet" as Route,
	/** One signed webhook for the events of every server (#107). */
	accountWebhook: "/account/webhook" as Route,
	/** Operator fleet view (v4 F4), only for `AccountDto.isAdmin`. */
	admin: "/admin" as Route,
	/** Operator price watch: costs, prices, margins and paused items. */
	adminPrices: "/admin/prices" as Route,
	/** Operators create complimentary servers (no checkout, never billed). */
	adminServers: "/admin/servers" as Route,
	/** The brand kit: logo files and the rules for using them. */
	brand: "/brand" as Route,
	dashboard: "/dashboard" as Route,
	deploy: (params?: { game?: string; plan?: string }) => {
		const search = new URLSearchParams();
		if (params?.game) {
			search.set("game", params.game);
		}
		if (params?.plan) {
			search.set("plan", params.plan);
		}
		const qs = search.toString();
		return (qs ? `/deploy?${qs}` : "/deploy") as Route;
	},
	/** "Forgot password?" (v6 U6). */
	forgotPassword: FORGOT_PASSWORD_PATH as Route,
	game: (gameId: string) => `/games/${gameId}` as Route,
	/** Every game, with search and a genre filter. */
	games: "/games" as Route,
	home: "/" as Route,
	/** Invitation accept page (F5); the token is the last path segment. */
	invite: (token: string) => `/invite/${encodeURIComponent(token)}` as Route,
	/** Legal documents (v5 B6), `/legal/terms` etc. */
	legal: (doc: LegalDocumentId) => `/legal/${doc}` as Route,
	login: (next?: string) =>
		(next ? `/login?next=${encodeURIComponent(next)}` : "/login") as Route,
	/** Public platform status (v6 L12). */
	platformStatus: "/status" as Route,
	pricing: "/pricing" as Route,
	/** Public status page (v4 F12). */
	publicStatus: (label: string) => `/s/${encodeURIComponent(label)}` as Route,
	/** Where the mailed reset link lands (v6 U6). */
	resetPassword: PASSWORD_RESET_PATH as Route,
	server: (id: string) => `/servers/${id}` as Route,
	/** Create an account; `next` is where to go once signed in. */
	signup: (next?: string) =>
		(next ? `/signup?next=${encodeURIComponent(next)}` : "/signup") as Route,
	success: (serverId: string) =>
		`/success?serverId=${encodeURIComponent(serverId)}` as Route,
	/** Support channels and troubleshooting (v5 H8). */
	support: "/support" as Route,
	/** Private wake page (#49); the token is the last path segment. */
	wakeLink: (token: string) => `/w/${encodeURIComponent(token)}` as Route,
};

/** Stands in for the panel's own origin: only paths are looked at. */
const PANEL_ORIGIN = "https://panel.invalid";

/**
 * Where `?next=` may lead: a path of the panel, normalised as the browser
 * would read it. URL parsing drops tabs and line breaks and reads `\` as
 * `/`, so a check of the raw text is not enough (#191). Anything else goes
 * to the dashboard.
 */
export function safeNextPath(next: string | null | undefined): Route {
	if (!(next?.startsWith("/") && URL.canParse(next, PANEL_ORIGIN))) {
		return routes.dashboard;
	}
	const { hash, origin, pathname, search } = new URL(next, PANEL_ORIGIN);
	// `/.//host` stays on the origin here, but its path alone would not.
	if (origin !== PANEL_ORIGIN || pathname.startsWith("//")) {
		return routes.dashboard;
	}
	return `${pathname}${search}${hash}` as Route;
}
