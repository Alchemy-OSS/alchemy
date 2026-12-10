import { describe, expect, test } from "bun:test";

import {
	CLIENT_CAPABILITIES,
	dtoForClient,
	type GameServerDto,
	parseClientCapabilities,
} from "./api";
import {
	OwnershipTransferResponseSchema,
	StartTransferInputSchema,
	TRANSFER_TTL_MS,
} from "./ownership-transfer";
import {
	AI_TOOL_PERMISSIONS,
	accessFor,
	accessWithoutMembers,
	CreateInviteInputSchema,
	canGrantPermissions,
	canManageMember,
	GRANTABLE_PERMISSIONS,
	grantablePermissionsFor,
	hasPermission,
	INVITE_TTL_MS,
	MAX_MEMBERS_PER_SERVER,
	MembersResponseSchema,
	normalizePermissions,
	OWNER_ACCESS,
	OWNER_ONLY_PERMISSIONS,
	PERMISSION_LABELS,
	PERMISSIONS,
	UpdateMemberInputSchema,
	withoutMembersPermission,
} from "./permissions";

const member = (permissions: string[]) => accessFor("member", permissions);
const MEMBER_TOOL = /member|invite/i;

describe("the members permission", () => {
	test("is grantable, labelled and never owner only", () => {
		expect(PERMISSIONS).toContain("members");
		expect(GRANTABLE_PERMISSIONS).toContain("members");
		expect(OWNER_ONLY_PERMISSIONS).toEqual(["billing", "delete"]);
		expect(PERMISSION_LABELS.members.label).toBe("Manage members");
		expect(normalizePermissions(["members"])).toEqual(["members"]);
	});

	test("billing and delete stay out of every grantable list", () => {
		for (const permission of OWNER_ONLY_PERMISSIONS) {
			expect(GRANTABLE_PERMISSIONS as readonly string[]).not.toContain(
				permission
			);
			expect(normalizePermissions([permission])).toEqual([]);
		}
		expect(
			CreateInviteInputSchema.safeParse({
				email: "a@b.test",
				permissions: ["members", "billing"],
			}).success
		).toBe(false);
		expect(
			UpdateMemberInputSchema.safeParse({ permissions: ["delete"] }).success
		).toBe(false);
	});

	test("the assistant has no member tool", () => {
		expect(Object.values(AI_TOOL_PERMISSIONS)).not.toContain("members");
		expect(
			Object.keys(AI_TOOL_PERMISSIONS).filter((tool) => MEMBER_TOOL.test(tool))
		).toEqual([]);
	});

	test("cap and expiry are unchanged", () => {
		expect(MAX_MEMBERS_PER_SERVER).toBe(20);
		expect(INVITE_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000);
		expect(TRANSFER_TTL_MS).toBe(INVITE_TTL_MS);
	});
});

describe("grantablePermissionsFor", () => {
	test("the owner may hand out every grantable permission", () => {
		expect(grantablePermissionsFor(OWNER_ACCESS)).toEqual([
			...GRANTABLE_PERMISSIONS,
		]);
	});

	test("a holder may hand out only what they hold", () => {
		expect(grantablePermissionsFor(member(["members", "power"]))).toEqual([
			"power",
			"members",
		]);
	});

	test("members without the permission, strangers: nothing", () => {
		expect(grantablePermissionsFor(member(["power", "settings"]))).toEqual([]);
		expect(grantablePermissionsFor(null)).toEqual([]);
		expect(grantablePermissionsFor(undefined)).toEqual([]);
	});

	test("owner only permissions of an API key access are never grantable", () => {
		// An owner's narrow API key reads as a member that may hold billing.
		const key = {
			permissions: ["members", "billing", "delete", "power"],
			role: "member",
		} as const;
		expect(
			grantablePermissionsFor({ ...key, permissions: [...key.permissions] })
		).toEqual(["power", "members"]);
	});
});

describe("canGrantPermissions", () => {
	const admin = member(["members", "console.write", "power"]);

	test("the owner grants any grantable set", () => {
		expect(canGrantPermissions(OWNER_ACCESS, [...GRANTABLE_PERMISSIONS])).toBe(
			true
		);
		expect(canGrantPermissions(OWNER_ACCESS, ["members"])).toBe(true);
	});

	test("nobody grants billing, delete or unknown names", () => {
		for (const access of [OWNER_ACCESS, admin]) {
			expect(canGrantPermissions(access, ["billing"])).toBe(false);
			expect(canGrantPermissions(access, ["power", "delete"])).toBe(false);
			expect(canGrantPermissions(access, ["power", "root"])).toBe(false);
		}
	});

	test("an empty request is refused", () => {
		expect(canGrantPermissions(OWNER_ACCESS, [])).toBe(false);
		expect(canGrantPermissions(admin, [])).toBe(false);
	});

	test("a holder grants a subset of their own permissions", () => {
		expect(canGrantPermissions(admin, ["power"])).toBe(true);
		expect(canGrantPermissions(admin, ["console.write"])).toBe(true);
		expect(canGrantPermissions(admin, ["members", "power"])).toBe(true);
	});

	test("a holder cannot grant what they lack (escalation)", () => {
		expect(canGrantPermissions(admin, ["files.read"])).toBe(false);
		expect(canGrantPermissions(admin, ["power", "settings"])).toBe(false);
		expect(canGrantPermissions(admin, [...GRANTABLE_PERMISSIONS])).toBe(false);
	});

	test("implied permissions count: mods implies files.read", () => {
		const modder = {
			// A key scope can hold mods without files.read.
			permissions: ["members", "mods"],
			role: "member",
		} as const;
		expect(
			canGrantPermissions({ ...modder, permissions: [...modder.permissions] }, [
				"mods",
			])
		).toBe(false);
		expect(canGrantPermissions(member(["members", "mods"]), ["mods"])).toBe(
			true
		);
	});

	test("a member without the permission grants nothing", () => {
		expect(canGrantPermissions(member(["power"]), ["power"])).toBe(false);
		expect(canGrantPermissions(null, ["power"])).toBe(false);
	});

	test("a holder cannot hand out members unless they hold it", () => {
		// `members` is what makes them a holder, so this is always held; the
		// point is that it is not granted through another permission.
		expect(canGrantPermissions(member(["settings"]), ["members"])).toBe(false);
	});
});

describe("canManageMember", () => {
	const admin = member(["members", "console.write", "power"]);

	test("the owner manages everyone", () => {
		expect(canManageMember(OWNER_ACCESS, [...GRANTABLE_PERMISSIONS])).toBe(
			true
		);
	});

	test("a holder manages members whose permissions are a subset of theirs", () => {
		expect(canManageMember(admin, ["power"])).toBe(true);
		expect(canManageMember(admin, ["console.read"])).toBe(true);
		// Equal sets are a subset too.
		expect(canManageMember(admin, ["members", "console.write", "power"])).toBe(
			true
		);
	});

	test("a holder cannot touch a member who holds more", () => {
		expect(canManageMember(admin, ["power", "settings"])).toBe(false);
		expect(canManageMember(admin, [...GRANTABLE_PERMISSIONS])).toBe(false);
		expect(canManageMember(admin, ["files.read"])).toBe(false);
	});

	test("members without the permission manage nobody", () => {
		expect(canManageMember(member(["power", "settings"]), ["power"])).toBe(
			false
		);
		expect(canManageMember(null, [])).toBe(false);
	});
});

describe("old clients never see the members permission", () => {
	const dto = (access: GameServerDto["access"]) =>
		({ access, pendingPlanId: null, planId: "ember" }) as GameServerDto;

	test("accessWithoutMembers drops only members", () => {
		const access = member(["members", "power"]);
		expect(accessWithoutMembers(access)).toEqual({
			permissions: ["power"],
			role: "member",
		});
		const plain = member(["power"]);
		expect(accessWithoutMembers(plain)).toBe(plain);
		expect(withoutMembersPermission(["power", "members"])).toEqual(["power"]);
	});

	test("the capability is part of the contract", () => {
		expect(CLIENT_CAPABILITIES).toContain("members-admin");
		expect(parseClientCapabilities("plans-v5").has("members-admin")).toBe(
			false
		);
	});

	test("a server DTO keeps members only for clients that parse it", () => {
		const server = dto(member(["members", "power"]));
		const current = dtoForClient(server, new Set(CLIENT_CAPABILITIES));
		expect(current).toBe(server);
		const old = dtoForClient(server, parseClientCapabilities("plans-v5"));
		expect(old.access).toEqual({ permissions: ["power"], role: "member" });
		const older = dtoForClient(server, new Set());
		expect(older.access?.permissions).toEqual(["power"]);
	});

	test("an owner stays the owner for old clients", () => {
		const old = dtoForClient(dto(OWNER_ACCESS), new Set());
		expect(old.access?.role).toBe("owner");
		expect(old.access?.permissions).not.toContain("members");
		expect(hasPermission(old.access, "members")).toBe(true);
	});

	test("a DTO without access or without members is returned as is", () => {
		const none = dto(undefined);
		expect(dtoForClient(none, parseClientCapabilities("plans-v5"))).toBe(none);
		const plain = dto(member(["power"]));
		expect(dtoForClient(plain, parseClientCapabilities("plans-v5"))).toBe(
			plain
		);
	});
});

describe("member and transfer DTOs", () => {
	test("answers of an older API still parse (new fields are optional)", () => {
		const parsed = MembersResponseSchema.safeParse({
			invites: [
				{
					createdAt: "2026-01-01T00:00:00.000Z",
					email: "a@b.test",
					expiresAt: "2026-01-08T00:00:00.000Z",
					id: "i1",
					invitedBy: "Owner",
					permissions: ["power"],
					status: "pending",
				},
			],
			members: [
				{
					createdAt: "2026-01-01T00:00:00.000Z",
					email: "o@b.test",
					id: "owner:s1",
					image: null,
					name: "Owner",
					permissions: [],
					role: "owner",
					userId: "u1",
				},
			],
		});
		expect(parsed.success).toBe(true);
	});

	test("the transfer input needs a member and the typed name", () => {
		expect(
			StartTransferInputSchema.safeParse({ confirmName: "My server" }).success
		).toBe(false);
		expect(
			StartTransferInputSchema.safeParse({
				confirmName: "My server",
				memberId: "m1",
			}).success
		).toBe(true);
		expect(
			OwnershipTransferResponseSchema.safeParse({ transfer: null }).success
		).toBe(true);
	});
});
