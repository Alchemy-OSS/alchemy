import { describe, expect, test } from "bun:test";
import { accessFor, OWNER_ACCESS } from "@alchemy/shared/permissions";

import { gameServer } from "../testing/game-server";
import {
	grantablePresets,
	INVITE_PRESETS,
	isGrantable,
	limitToGrantable,
} from "./access";
import { tabPrefetchPlan } from "./prefetch";
import { panelKeys } from "./queries";
import {
	CUSTOM_ROLE,
	grantableOn,
	inviteCreatedText,
	inviteEmailError,
	inviteLinkOpen,
	isValidInviteEmail,
	mayManage,
	permissionSummary,
	permissionsForRole,
	roleChoices,
	roleLabel,
	seatsUsed,
} from "./settings-members";

describe("settings members", () => {
	test("roles are named after the matching preset", () => {
		expect(roleLabel("owner", [])).toBe("Owner");
		expect(roleLabel("member", ["console.read", "files.read"])).toBe("Viewer");
		expect(
			roleLabel("member", ["console.write", "files.read", "power", "players"])
		).toBe("Operator");
		expect(roleLabel("member", ["backups"])).toBe(CUSTOM_ROLE);
	});

	test("the summary says what a member can do in one sentence", () => {
		expect(permissionSummary("owner", [])).toBe(
			"Can do everything, including billing and deleting the server."
		);
		expect(permissionSummary("member", [])).toBe("Has no permissions yet.");
		expect(permissionSummary("member", ["console.read", "files.read"])).toBe(
			"Can view the console and view files."
		);
		expect(permissionSummary("member", ["members"])).toBe(
			"Can manage members."
		);
	});

	test("a permission that another one covers is left out", () => {
		const summary = permissionSummary("member", [
			"console.write",
			"files.write",
		]);
		expect(summary).toContain("run commands");
		expect(summary).toContain("change files");
		expect(summary).not.toContain("view the console");
		expect(summary).not.toContain("view files");
	});

	test("an admin is summed up, not listed", () => {
		const admin = permissionsForRole("Admin") ?? [];
		expect(permissionSummary("member", admin)).toBe(
			"Can do everything except billing and deleting the server."
		);
	});

	test("role choices end with Custom, which has no fixed permissions", () => {
		expect(roleChoices()).toEqual(["Viewer", "Operator", "Admin", CUSTOM_ROLE]);
		expect(permissionsForRole(CUSTOM_ROLE)).toBeNull();
		expect(permissionsForRole("Viewer")).toEqual([
			"console.read",
			"files.read",
		]);
	});

	test("seats count members besides the owner and open invites", () => {
		expect(
			seatsUsed(
				[{ role: "owner" }, { role: "member" }, { role: "member" }],
				[{ status: "pending" }, { status: "accepted" }, { status: "revoked" }]
			)
		).toBe(3);
	});

	test("an invite email is checked before sending", () => {
		expect(inviteEmailError("", [])).toBeNull();
		expect(inviteEmailError("sam", [])).toBe("Enter a full email address");
		expect(inviteEmailError("Sam@Example.com", ["sam@example.com"])).toBe(
			"This person already has access"
		);
		expect(inviteEmailError(" sam@example.com ", [])).toBeNull();
		expect(isValidInviteEmail("sam@example.com")).toBe(true);
		expect(isValidInviteEmail("sam@example")).toBe(false);
	});
});

describe("members who manage members", () => {
	const helper = accessFor("member", ["members", "power", "console.read"]);

	test("the API says what may be handed out, an older one leaves it to the access", () => {
		expect(grantableOn({ grantable: ["power"] }, helper)).toEqual(["power"]);
		expect(grantableOn(undefined, helper)).toEqual([
			"console.read",
			"power",
			"members",
		]);
		expect(grantableOn({}, OWNER_ACCESS)).toContain("files.write");
	});

	test("a permission is only offered together with what it implies", () => {
		expect(isGrantable("power", ["power"])).toBe(true);
		expect(isGrantable("files.read", ["power"])).toBe(false);
		// Editing files brings viewing them along.
		expect(isGrantable("files.write", ["files.write"])).toBe(false);
		expect(isGrantable("files.write", ["files.read", "files.write"])).toBe(
			true
		);
	});

	test("presets that need more than the caller has are left out", () => {
		const labels = (grantable: Parameters<typeof grantablePresets>[0]) =>
			grantablePresets(grantable).map((preset) => preset.label);
		expect(labels(["members"])).toEqual([]);
		expect(labels(["console.read", "files.read", "members"])).toEqual([
			"Viewer",
		]);
		expect(labels(grantableOn(undefined, OWNER_ACCESS))).toEqual(
			INVITE_PRESETS.map((preset) => preset.label)
		);
	});

	test("an invite never asks for more than the caller may give", () => {
		expect(
			limitToGrantable(["console.read", "files.read"], ["console.read"])
		).toEqual(["console.read"]);
		expect(limitToGrantable(["files.read"], ["members"])).toEqual([]);
	});

	test("only manageable members and invites get buttons, never the owner", () => {
		expect(mayManage({ manageable: false, role: "owner" })).toBe(false);
		expect(mayManage({ role: "owner" })).toBe(false);
		expect(mayManage({ manageable: true, role: "member" })).toBe(true);
		expect(mayManage({ manageable: false, role: "member" })).toBe(false);
		expect(mayManage({ manageable: false })).toBe(false);
		// An API from before the flag only answers the owner.
		expect(mayManage({ role: "member" })).toBe(true);
		expect(mayManage({})).toBe(true);
	});

	test("the member list loads ahead for whoever sees the card", () => {
		const planned = (permissions: string[]) =>
			tabPrefetchPlan(
				"settings",
				"s1",
				gameServer({ access: accessFor("member", permissions) })
			).map((entry) => entry.queryKey.join("/"));
		const members = panelKeys.members("s1").join("/");
		expect(planned(["members"])).toContain(members);
		expect(planned(["settings"])).not.toContain(members);
	});
});

describe("a new invite", () => {
	const result = {
		invite: {
			createdAt: "2026-11-28T12:00:00.000Z",
			email: "friend@example.test",
			expiresAt: "2026-12-05T12:00:00.000Z",
			id: "i1",
			invitedBy: "owner",
			permissions: ["power" as const],
			status: "pending" as const,
		},
		inviteUrl: "https://app.test/invite/x",
	};

	test("the message says whether the link was emailed", () => {
		expect(inviteCreatedText({ ...result, emailed: true })).toBe(
			"Invitation emailed to friend@example.test"
		);
		expect(inviteCreatedText({ ...result, emailed: false })).toBe(
			"Invitation created for friend@example.test. No email was sent, so share the link yourself"
		);
		// An older API does not say.
		expect(inviteCreatedText(result)).toBe(
			"Invitation created for friend@example.test"
		);
	});

	test("its link goes away once a newer list has it no longer", () => {
		const created = { at: 1000, result };
		const pending = [{ id: "i1", status: "pending" }];
		expect(inviteLinkOpen(created, undefined, 0)).toBe(true);
		expect(inviteLinkOpen(created, [], 900)).toBe(true);
		expect(inviteLinkOpen(created, pending, 1100)).toBe(true);
		expect(inviteLinkOpen(created, [], 1100)).toBe(false);
		expect(
			inviteLinkOpen(created, [{ id: "i1", status: "expired" }], 1100)
		).toBe(false);
	});
});
