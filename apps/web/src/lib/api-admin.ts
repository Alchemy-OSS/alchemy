import type {
	AdminCreateServerInput,
	AdminServerOptions,
} from "@alchemy/shared/admin-servers";
import type { DetachServerResponse } from "@alchemy/shared/adopted-servers";
import type { CreateServerResponse } from "@alchemy/shared/api";
import type {
	FleetRedeployInput,
	FleetResponse,
	FleetRolloutDto,
} from "@alchemy/shared/fleet";
import type {
	PriceWatchAdmin,
	PriceWatchSummary,
} from "@alchemy/shared/price-watch/dto";
import type { PriorityAccountsResponse } from "@alchemy/shared/priority-support";
import type {
	ResetStaffInput,
	StaffListDto,
} from "@alchemy/shared/staff-sign-in";
import type {
	ClearUnpaidAccountInput,
	ClearUnpaidAccountResponse,
	UnpaidAccountsResponse,
} from "@alchemy/shared/unpaid-accounts";

import { type Json, queryString, request } from "@/lib/api-request";

const enc = encodeURIComponent;

/** The `/api/admin/*` calls, for Alchemy admins only. */
export const adminApi = {
	/** Accept the prices Hetzner returns now (the sanity guard refused them). */
	acceptPriceWatch: () =>
		request<{ summary: PriceWatchSummary }>(
			"POST",
			"/admin/price-watch/accept"
		),
	cancelRollout: (rolloutId: string) =>
		request<FleetRolloutDto>(
			"POST",
			`/admin/fleet/rollouts/${enc(rolloutId)}/cancel`
		),
	/** Clear an account's unpaid mark: its invoice can no longer be paid. */
	clearUnpaidAccount: (userId: string, input: ClearUnpaidAccountInput) =>
		request<ClearUnpaidAccountResponse>(
			"POST",
			`/admin/unpaid-accounts/${enc(userId)}/clear`,
			input as Json
		),
	/** A complimentary server: no checkout, never billed. */
	createServer: (input: AdminCreateServerInput) =>
		request<CreateServerResponse>("POST", "/admin/servers", input as Json),
	/**
	 * Stop managing an adopted server (#55): Alchemy forgets it and revokes
	 * the agent's key. The machine and the game keep running untouched.
	 */
	detachServer: (serverId: string) =>
		request<DetachServerResponse>(
			"POST",
			`/admin/servers/${enc(serverId)}/detach`
		),
	fleet: (filters: { egress?: string; outdated?: boolean; q?: string } = {}) =>
		request<FleetResponse>("GET", `/admin/fleet${queryString(filters)}`),
	haltRollout: (rolloutId: string) =>
		request<FleetRolloutDto>(
			"POST",
			`/admin/fleet/rollouts/${enc(rolloutId)}/halt`
		),
	/** The price watch: every item's cost, price and margin, pauses, versions. */
	priceWatch: () => request<PriceWatchAdmin>("GET", "/admin/price-watch"),
	/** Add-ons wave: accounts whose support requests carry the priority mark. */
	priorityAccounts: () =>
		request<PriorityAccountsResponse>("GET", "/admin/priority-support"),
	redeploy: (input: FleetRedeployInput) =>
		request<FleetRolloutDto>("POST", "/admin/fleet/redeploy", input as Json),
	/** Let an admin who lost their device back in (#119). Asks every time. */
	resetStaff: (userId: string, input: ResetStaffInput) =>
		request<{ ok: true }>(
			"POST",
			`/admin/staff/${enc(userId)}/reset-two-step`,
			input as Json
		),
	resumeRollout: (rolloutId: string) =>
		request<FleetRolloutDto>(
			"POST",
			`/admin/fleet/rollouts/${enc(rolloutId)}/resume`
		),
	/** Run the price watch now. */
	runPriceWatch: () =>
		request<{ summary: PriceWatchSummary }>("POST", "/admin/price-watch/run"),
	/** Providers, regions and sizes of complimentary servers (configured only). */
	serverOptions: () =>
		request<AdminServerOptions>("GET", "/admin/servers/options"),
	/** The admins and how each signs in. */
	staff: () => request<StaffListDto>("GET", "/admin/staff"),
	/** Accounts that owe an invoice. */
	unpaidAccounts: () =>
		request<UnpaidAccountsResponse>("GET", "/admin/unpaid-accounts"),
};
