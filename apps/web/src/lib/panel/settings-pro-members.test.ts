import { describe, expect, test } from "bun:test";

import {
	CUSTOM_ROLE,
	inviteEmailError,
	isValidInviteEmail,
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
