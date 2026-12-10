import type {
	AcceptTransferResponse,
	OwnershipTransferResponse,
	StartTransferInput,
} from "@alchemy/shared/ownership-transfer";
import type {
	CreateInviteInput,
	CreateInviteResponse,
	GrantablePermission,
	MemberDto,
	MembersResponse,
} from "@alchemy/shared/permissions";

import { request } from "@/lib/api-request";

/** Sub-users (F5) and the ownership transfer; `api.members` in `./api.ts`. */
export const membersApi = {
	invite: (id: string, input: CreateInviteInput) =>
		request<CreateInviteResponse>(
			"POST",
			`/servers/${id}/members/invites`,
			input
		),
	list: (id: string) =>
		request<MembersResponse>("GET", `/servers/${id}/members`),
	/** Remove a member; a member removing their own row leaves the server. */
	remove: (id: string, memberId: string) =>
		request<{ ok: true }>("DELETE", `/servers/${id}/members/${memberId}`),
	revokeInvite: (id: string, inviteId: string) =>
		request<{ ok: true }>(
			"DELETE",
			`/servers/${id}/members/invites/${inviteId}`
		),
	/**
	 * Ownership transfer: the owner offers the server to a member and can
	 * cancel; that member accepts or declines. Billing can block it
	 * (`blocked`, or 409 `transfer_blocked`).
	 */
	transfer: {
		/** Session only: the new owner must be signed in. */
		accept: (id: string) =>
			request<AcceptTransferResponse>(
				"POST",
				`/servers/${id}/members/transfer/accept`
			),
		/** The owner withdraws the offer. */
		cancel: (id: string) =>
			request<{ ok: true }>("DELETE", `/servers/${id}/members/transfer`),
		/** The member it is offered to says no (the same route as cancel). */
		decline: (id: string) =>
			request<{ ok: true }>("DELETE", `/servers/${id}/members/transfer`),
		/** The pending offer for the owner and its target; `transfer: null` otherwise. */
		get: (id: string) =>
			request<OwnershipTransferResponse>(
				"GET",
				`/servers/${id}/members/transfer`
			),
		/** Owner, session only: `confirmName` is the server's name, typed. */
		offer: (id: string, input: StartTransferInput) =>
			request<OwnershipTransferResponse>(
				"POST",
				`/servers/${id}/members/transfer`,
				input
			),
	},
	update: (id: string, memberId: string, permissions: GrantablePermission[]) =>
		request<MemberDto>("PATCH", `/servers/${id}/members/${memberId}`, {
			permissions,
		}),
};
