import type { RequestOptions, Schemas } from "../types";
import { Resource } from "./base";

export class Members extends Resource {
	/** Members and open invites. Needs an owner key. */
	list(id: string, options?: RequestOptions) {
		return this.http.request("get", "/api/servers/{id}/members", {
			...options,
			params: { id },
		});
	}

	invite(
		id: string,
		body: Schemas["CreateInviteInput"],
		options?: RequestOptions
	) {
		return this.http.request("post", "/api/servers/{id}/members/invites", {
			...options,
			body,
			params: { id },
		});
	}

	revokeInvite(id: string, inviteId: string, options?: RequestOptions) {
		return this.http.request(
			"delete",
			"/api/servers/{id}/members/invites/{inviteId}",
			{ ...options, params: { id, inviteId } }
		);
	}

	update(
		id: string,
		memberId: string,
		body: Schemas["UpdateMemberInput"],
		options?: RequestOptions
	) {
		return this.http.request("patch", "/api/servers/{id}/members/{memberId}", {
			...options,
			body,
			params: { id, memberId },
		});
	}

	/** Remove a member; `"me"` leaves a server shared with you. */
	remove(id: string, memberId: string, options?: RequestOptions) {
		return this.http.request("delete", "/api/servers/{id}/members/{memberId}", {
			...options,
			params: { id, memberId },
		});
	}
}
