import { routes } from "@/lib/routes";

import type { CommandEntry, CommandGroupId, CommandIcon } from "./commands";

type PageEntry = (
	id: string,
	group: CommandGroupId,
	icon: CommandIcon,
	label: string,
	href: string,
	keywords: readonly string[]
) => CommandEntry;

/** The account's own pages in the command menu, in the order of its menu. */
export function accountPages(page: PageEntry, sftp: boolean): CommandEntry[] {
	const entry = (
		id: string,
		icon: CommandIcon,
		label: string,
		href: string,
		keywords: readonly string[]
	) =>
		page(`account-${id}`, "account", icon, label, href, [
			"account",
			...keywords,
		]);
	return [
		entry("security", "account", "Security", routes.accountSecurity, [
			"two-factor",
			"2fa",
			"sessions",
			"password",
		]),
		entry("api-keys", "key", "API keys", routes.accountApiKeys, ["token"]),
		...(sftp
			? [entry("sftp", "sftp", "SFTP", routes.accountSftp, ["password", "ftp"])]
			: []),
		entry("webhook", "webhook", "Webhook", routes.accountWebhook, [
			"events",
			"billing",
			"integration",
		]),
		entry("audit", "audit", "Audit log", routes.accountAudit, [
			"history",
			"csv",
		]),
		entry("preferences", "settings", "Preferences", routes.accountPreferences, [
			"time zone",
			"timezone",
			"clock",
		]),
		entry("data", "data", "Data and deletion", routes.accountData, [
			"export",
			"delete account",
		]),
	];
}
