import { afterEach, describe, expect, test } from "bun:test";
import type { OwnershipTransferDto } from "@alchemy/shared/ownership-transfer";
import type { MemberDto } from "@alchemy/shared/permissions";

import { api } from "../api";
import { ApiRequestError, SERVER_URL } from "../api-request";
import {
	isTransferBlocked,
	isTransferGone,
	offerForMe,
	ownerTransferState,
	transferCandidates,
	transferNameMatches,
} from "./ownership-transfer";

const TRANSFER: OwnershipTransferDto = {
	expiresAt: "2026-12-18T12:00:00.000Z",
	fromName: "Olive",
	fromUserId: "u-owner",
	startedAt: "2026-12-11T12:00:00.000Z",
	toEmail: "ada@example.test",
	toName: "Ada",
	toUserId: "u-ada",
};
const BLOCKED = "A free trial server cannot be handed over";

const member = (role: "owner" | "member", id: string): MemberDto => ({
	createdAt: "2026-12-01T00:00:00.000Z",
	email: `${id}@example.test`,
	id,
	image: null,
	name: id,
	permissions: [],
	role,
	userId: `u-${id}`,
});

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
});

describe("ownership transfer: what the owner sees", () => {
	test("only accepted members can receive the server", () => {
		const members = [member("owner", "o"), member("member", "a")];
		expect(transferCandidates(members).map((m) => m.id)).toEqual(["a"]);
	});

	test("a pending offer always shows, with the billing block if any", () => {
		expect(
			ownerTransferState({ blocked: null, transfer: TRANSFER }, 1)
		).toEqual({ blocked: null, kind: "pending", transfer: TRANSFER });
		expect(
			ownerTransferState({ blocked: BLOCKED, transfer: TRANSFER }, 0).kind
		).toBe("pending");
	});

	test("billing that blocks it replaces the button with the reason", () => {
		expect(ownerTransferState({ blocked: BLOCKED, transfer: null }, 3)).toEqual(
			{
				kind: "blocked",
				reason: BLOCKED,
			}
		);
	});

	test("without members there is nobody to offer it to", () => {
		expect(ownerTransferState({ blocked: null, transfer: null }, 0).kind).toBe(
			"no-members"
		);
		expect(ownerTransferState({ transfer: null }, 2).kind).toBe("ready");
	});

	test("the typed name must match the server's name", () => {
		expect(transferNameMatches("My server", " My server ")).toBe(true);
		expect(transferNameMatches("My server", "my server")).toBe(false);
		expect(transferNameMatches("", "")).toBe(false);
	});
});

describe("ownership transfer: what the member sees", () => {
	test("an offer shows only when the API returns one", () => {
		expect(offerForMe(undefined)).toBeNull();
		expect(offerForMe({ transfer: null })).toBeNull();
		expect(offerForMe({ blocked: BLOCKED, transfer: TRANSFER })).toEqual({
			blocked: BLOCKED,
			transfer: TRANSFER,
		});
		expect(offerForMe({ transfer: TRANSFER })?.blocked).toBeNull();
	});

	test("error codes tell a billing block from an offer that is gone", () => {
		const blocked = new ApiRequestError(409, "transfer_blocked", BLOCKED);
		const gone = new ApiRequestError(409, "transfer_unavailable", "Expired");
		expect(isTransferBlocked(blocked)).toBe(true);
		expect(isTransferGone(blocked)).toBe(false);
		expect(isTransferGone(gone)).toBe(true);
		expect(isTransferBlocked(new Error("transfer_blocked"))).toBe(false);
	});
});

describe("ownership transfer: API calls", () => {
	test("each call uses its route", async () => {
		const sent: { body: unknown; method?: string; url: string }[] = [];
		globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
			sent.push({
				body: init?.body ? JSON.parse(String(init.body)) : undefined,
				method: init?.method,
				url: String(input),
			});
			return Promise.resolve(Response.json({ transfer: null }));
		}) as typeof fetch;
		await api.members.transfer.get("s1");
		await api.members.transfer.offer("s1", {
			confirmName: "My server",
			memberId: "m1",
		});
		await api.members.transfer.cancel("s1");
		await api.members.transfer.decline("s1");
		await api.members.transfer.accept("s1");
		const base = `${SERVER_URL}/api/servers/s1/members/transfer`;
		// Reads carry the client capabilities in the query.
		expect(sent.map((call) => [call.method, call.url.split("?")[0]])).toEqual([
			["GET", base],
			["POST", base],
			["DELETE", base],
			["DELETE", base],
			["POST", `${base}/accept`],
		]);
		expect(sent[1]?.body).toEqual({ confirmName: "My server", memberId: "m1" });
	});
});
