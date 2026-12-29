/** Shared TanStack Query keys so dashboard, success page and panel caches line up. */
export const queryKeys = {
	/** `GET /api/account` (v4). */
	account: ["account"] as const,
	/** `GET /api/account/audit` (v6 L8), per server filter. */
	accountAudit: (serverId: string | null) =>
		["account", "audit", serverId ?? "all"] as const,
	/** `GET /api/account/deletion` (v5 H7). */
	accountDeletion: ["account", "deletion"] as const,
	/** `GET /api/account/sessions` (v6 L8). */
	accountSessions: ["account", "sessions"] as const,
	/** `GET /api/auth/step-up/status` (#119); follows every account change. */
	accountStaffStatus: ["account", "staff-status"] as const,
	/** `GET /api/account/webhook` (#107); also the start of its deliveries. */
	accountWebhook: ["account", "webhook"] as const,
	/** `GET /api/account/webhook/deliveries` (#107). */
	accountWebhookDeliveries: ["account", "webhook", "deliveries"] as const,
	/** Everything under `/api/admin`. */
	admin: ["admin"] as const,
	adminFleet: ["admin", "fleet"] as const,
	/** `GET /api/admin/price-watch`. */
	adminPriceWatch: ["admin", "price-watch"] as const,
	/** `GET /api/admin/priority-support` (add-ons wave). */
	adminPriorityAccounts: ["admin", "priority-support"] as const,
	/** `GET /api/admin/servers/options` (complimentary servers). */
	adminServerOptions: ["admin", "server-options"] as const,
	/** `GET /api/admin/staff` (#119). */
	adminStaff: ["admin", "staff"] as const,
	/** `GET /api/admin/unpaid-accounts` (#17). */
	adminUnpaidAccounts: ["admin", "unpaid-accounts"] as const,
	apiKeys: ["account", "api-keys"] as const,
	catalog: ["catalog"] as const,
	minecraftVersions: (type: string, snapshots: boolean) =>
		["catalog", "minecraft-versions", type, snapshots] as const,
	/** `GET /api/plans/availability` (v5 B3). */
	planAvailability: ["catalog", "availability"] as const,
	/** `GET /api/account/addons/priority-support` (add-ons wave). */
	prioritySupport: ["account", "priority-support"] as const,
	publicStatus: (label: string) => ["public-status", label] as const,
	server: (id: string) => ["servers", id] as const,
	servers: ["servers"] as const,
	sftpCredential: ["account", "sftp"] as const,
	subdomain: (label: string) => ["subdomain", label] as const,
	/**
	 * `GET /api/catalog/value` (issue #99). Under `planAvailability`, so
	 * refreshing the plan stock refreshes the Value stock too.
	 */
	valueStock: ["catalog", "availability", "value"] as const,
	/** `GET /api/xpromo` (Renown cross-promo), per surface. */
	xpromo: (surface: string) => ["xpromo", surface] as const,
};
