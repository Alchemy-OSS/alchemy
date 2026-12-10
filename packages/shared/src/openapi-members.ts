import { type ApiRoute, Ok, route, SERVER_PATH as S } from "./openapi-route";
import {
	AcceptTransferResponseSchema,
	OwnershipTransferResponseSchema,
	StartTransferInputSchema,
} from "./ownership-transfer";
import {
	AcceptInviteResponseSchema,
	CreateInviteInputSchema,
	CreateInviteResponseSchema,
	InvitePreviewSchema,
	MemberDtoSchema,
	MembersResponseSchema,
	UpdateMemberInputSchema,
} from "./permissions";

/**
 * Members, invites and the ownership transfer (`./permissions.ts`,
 * `./ownership-transfer.ts`). Managing members needs the `members`
 * permission (within the guard rails of the server's member rules);
 * leaving is open to every member. A transfer is started by the owner and
 * accepted by the member it is offered to, both signed in.
 */
export const MEMBER_ROUTES: readonly ApiRoute[] = [
	route({
		access: "members",
		auth: "user",
		method: "GET",
		path: `${S}/members`,
		response: MembersResponseSchema,
		since: "v2",
		summary: "Members and invites",
		tag: "Members",
	}),
	route({
		access: "members",
		agent: { secretFields: ["inviteUrl"] },
		auth: "user",
		body: CreateInviteInputSchema,
		method: "POST",
		path: `${S}/members/invites`,
		response: CreateInviteResponseSchema,
		since: "v2",
		summary: "Invite a member",
		tag: "Members",
	}),
	route({
		access: "members",
		auth: "user",
		method: "DELETE",
		path: `${S}/members/invites/{inviteId}`,
		response: Ok,
		since: "v2",
		summary: "Revoke an invite",
		tag: "Members",
	}),
	route({
		access: "members",
		auth: "user",
		body: UpdateMemberInputSchema,
		method: "PATCH",
		path: `${S}/members/{memberId}`,
		response: MemberDtoSchema,
		since: "v2",
		summary: "Change a member's permissions",
		tag: "Members",
	}),
	route({
		access: "member",
		auth: "user",
		method: "DELETE",
		path: `${S}/members/{memberId}`,
		response: Ok,
		since: "v2",
		summary: "Remove a member (or leave with `me`)",
		tag: "Members",
	}),
	route({
		access: "member",
		auth: "user",
		method: "GET",
		path: `${S}/members/transfer`,
		response: OwnershipTransferResponseSchema,
		since: "v7",
		summary:
			"The pending ownership transfer (the owner and the member it is offered to)",
		tag: "Members",
	}),
	route({
		access: "owner",
		auth: "session",
		body: StartTransferInputSchema,
		method: "POST",
		path: `${S}/members/transfer`,
		response: OwnershipTransferResponseSchema,
		since: "v7",
		summary: "Offer ownership of the server to a member",
		tag: "Members",
	}),
	route({
		access: "member",
		auth: "user",
		method: "DELETE",
		path: `${S}/members/transfer`,
		response: Ok,
		since: "v7",
		summary:
			"Cancel an ownership transfer (the owner) or decline it (the member it is offered to)",
		tag: "Members",
	}),
	route({
		access: "member",
		auth: "session",
		method: "POST",
		path: `${S}/members/transfer/accept`,
		response: AcceptTransferResponseSchema,
		since: "v7",
		summary: "Accept ownership of the server",
		tag: "Members",
	}),
	route({
		auth: "session",
		method: "GET",
		path: "/api/invites/{token}",
		response: InvitePreviewSchema,
		since: "v2",
		summary: "Preview an invite",
		tag: "Members",
	}),
	route({
		auth: "session",
		method: "POST",
		path: "/api/invites/{token}/accept",
		response: AcceptInviteResponseSchema,
		since: "v2",
		summary: "Accept an invite",
		tag: "Members",
	}),
];
