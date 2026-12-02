import { describe, expect, test } from "bun:test";
import {
	CLIENT_CAPABILITIES,
	parseClientCapabilities,
	type ServerSocketMessage,
} from "@alchemy/shared/api";
import { type ApiKeyScope, apiKeyAccess } from "@alchemy/shared/api-keys";
import {
	accessFor,
	GRANTABLE_PERMISSIONS,
	type GrantablePermission,
	INVITE_TTL_MS,
	OWNER_ACCESS,
	PERMISSIONS,
	type ServerAccess,
} from "@alchemy/shared/permissions";

import type { BillingMode } from "@alchemy/shared/billing-mode";
import { transferEmail } from "../src/lib/email";
import { ApiHttpError } from "../src/lib/errors";
import { accessFrameForClient, filterFrame } from "../src/routes/socket";
import { accessForUser } from "../src/services/access";
import {
	keyScope,
	SCOPE_PERMISSIONS_VERSION,
	upgradeLegacyScope,
} from "../src/services/api-keys";
import {
	actorRole,
	assertCanGrant,
	assertCanManage,
	assertCanRevokeInvite,
	invitesToRevoke,
	inviterMayStillInvite,
	isManageable,
	manageRefusal,
	notGrantable,
} from "../src/services/member-rules";
import {
	FORMER_OWNER_PERMISSIONS,
	nameConfirmed,
	newTransfer,
	pendingTransfer,
	toTransferDto,
	transferableStatus,
	transferBillingDecision,
} from "../src/services/ownership-transfer";

/**
 * Guard rails of the `members` permission and of ownership transfer that
 * need no database. The routes themselves are covered by
 * `members-admin-mongo.test.ts`.
 */

const OWNER = "u-owner";
const ADMIN = "u-admin";
const OTHER = "u-other";

const member = (...permissions: string[]): ServerAccess =>
	accessFor("member", permissions);
const admin = member("members", "console.write", "power");
const context = { callerId: ADMIN, ownerId: OWNER };

function forbiddenMessage(run: () => void): string | null {
	try {
		run();
		return null;
	} catch (error) {
		expect(error).toBeInstanceOf(ApiHttpError);
		expect((error as ApiHttpError).status).toBe(403);
		return (error as ApiHttpError).message;
	}
}

describe("members: who may grant what", () => {
	test("the owner grants every grantable permission, also members", () => {
		expect(
			forbiddenMessage(() =>
				assertCanGrant(OWNER_ACCESS, [...GRANTABLE_PERMISSIONS])
			)
		).toBeNull();
	});

	test("a holder grants only permissions they hold", () => {
		expect(
			forbiddenMessage(() => assertCanGrant(admin, ["console.read", "power"]))
		).toBeNull();
		expect(
			forbiddenMessage(() => assertCanGrant(admin, ["members"]))
		).toBeNull();
	});

	test("escalation: a holder cannot grant what they lack", () => {
		const message = forbiddenMessage(() =>
			assertCanGrant(admin, ["power", "settings", "files.read"])
		);
		expect(message).toContain("permissions you have yourself");
		expect(message).toContain("Settings");
		expect(message).toContain("View files");
		expect(notGrantable(admin, ["power", "settings"])).toEqual(["Settings"]);
	});

	test("escalation: every grantable permission at once is refused", () => {
		expect(
			forbiddenMessage(() => assertCanGrant(admin, [...GRANTABLE_PERMISSIONS]))
		).not.toBeNull();
	});

	test("billing and delete are refused even for the owner", () => {
		for (const access of [OWNER_ACCESS, admin]) {
			for (const permission of ["billing", "delete"]) {
				expect(
					forbiddenMessage(() =>
						assertCanGrant(access, [permission as GrantablePermission])
					)
				).not.toBeNull();
			}
		}
	});

	test("a member without the permission grants nothing", () => {
		expect(
			forbiddenMessage(() => assertCanGrant(member("power"), ["power"]))
		).not.toBeNull();
	});

	test("an API key grants no more than its own scope holds", () => {
		// A holder's key scoped to power + members: the user also holds
		// settings, the key does not.
		const user = member("members", "power", "settings");
		const scope: ApiKeyScope = {
			ownerKey: false,
			permissions: ["power", "members"],
			serverIds: "*",
		};
		const key = apiKeyAccess(user, scope, "s1") as ServerAccess;
		expect(forbiddenMessage(() => assertCanGrant(key, ["power"]))).toBeNull();
		expect(
			forbiddenMessage(() => assertCanGrant(key, ["settings"]))
		).not.toBeNull();
	});
});

describe("members: who may edit or remove whom", () => {
	test("the owner manages every member", () => {
		expect(
			manageRefusal(
				OWNER_ACCESS,
				{ permissions: [...GRANTABLE_PERMISSIONS], userId: OTHER },
				{ action: "edit", callerId: OWNER, ownerId: OWNER }
			)
		).toBeNull();
	});

	test("a holder manages a member whose permissions are a subset", () => {
		for (const action of ["edit", "remove"] as const) {
			expect(
				manageRefusal(
					admin,
					{ permissions: ["power"], userId: OTHER },
					{ ...context, action }
				)
			).toBeNull();
		}
		expect(isManageable(admin, { permissions: [], userId: OTHER }, context)).toBe(
			true
		);
	});

	test("a holder cannot edit or remove a member who holds more", () => {
		for (const action of ["edit", "remove"] as const) {
			const refusal = manageRefusal(
				admin,
				{ permissions: ["power", "settings"], userId: OTHER },
				{ ...context, action }
			);
			expect(refusal).toContain("permissions you don't have");
		}
		expect(
			isManageable(
				admin,
				{ permissions: [...GRANTABLE_PERMISSIONS], userId: OTHER },
				context
			)
		).toBe(false);
	});

	test("never the owner", () => {
		for (const action of ["edit", "remove"] as const) {
			expect(
				manageRefusal(
					admin,
					// Even a (stray) row with no permissions at all.
					{ permissions: [], userId: OWNER },
					{ ...context, action }
				)
			).toBe("The owner cannot be changed or removed");
		}
		expect(isManageable(admin, { permissions: [], userId: OWNER }, context)).toBe(
			false
		);
	});

	test("never their own entry through the edit route", () => {
		expect(
			manageRefusal(
				admin,
				{ permissions: ["power"], userId: ADMIN },
				{ ...context, action: "edit" }
			)
		).toBe("You cannot change your own permissions");
		expect(
			isManageable(admin, { permissions: ["power"], userId: ADMIN }, context)
		).toBe(false);
	});

	test("a member without the permission manages nobody", () => {
		const refusal = manageRefusal(
			member("power", "settings"),
			{ permissions: ["power"], userId: OTHER },
			{ ...context, action: "remove" }
		);
		expect(refusal).toContain("Manage members");
		expect(
			forbiddenMessage(() =>
				assertCanManage(
					member("power"),
					{ permissions: [], userId: OTHER },
					{ ...context, action: "remove" }
				)
			)
		).not.toBeNull();
	});

	test("a peer admin with the same permissions can be managed, one with more cannot", () => {
		expect(
			manageRefusal(
				admin,
				{ permissions: ["members", "console.write", "power"], userId: OTHER },
				{ ...context, action: "remove" }
			)
		).toBeNull();
		expect(
			manageRefusal(
				admin,
				{ permissions: [...GRANTABLE_PERMISSIONS], userId: OTHER },
				{ ...context, action: "remove" }
			)
		).not.toBeNull();
	});
});

describe("members: invites", () => {
	test("a holder revokes only invites within their own permissions", () => {
		expect(
			forbiddenMessage(() => assertCanRevokeInvite(admin, ["power"]))
		).toBeNull();
		expect(
			forbiddenMessage(() => assertCanRevokeInvite(admin, ["power", "backups"]))
		).toContain("permissions you don't have");
		expect(
			forbiddenMessage(() =>
				assertCanRevokeInvite(OWNER_ACCESS, [...GRANTABLE_PERMISSIONS])
			)
		).toBeNull();
	});

	test("invites of a demoted or removed member are revoked", () => {
		const invites = [
			{ id: "a", permissions: ["power"] },
			{ id: "b", permissions: ["power", "members"] },
			{ id: "c", permissions: ["console.read"] },
		];
		// Still a holder, but without console access now.
		expect(
			invitesToRevoke(member("members", "power"), invites).map((i) => i.id)
		).toEqual(["c"]);
		// Lost `members`: nothing they sent may stay.
		expect(
			invitesToRevoke(member("power", "console.read"), invites).map((i) => i.id)
		).toEqual(["a", "b", "c"]);
		// Removed.
		expect(invitesToRevoke(null, invites)).toHaveLength(3);
	});

	test("an invite is only good while its sender could still send it", () => {
		const invite = { invitedBy: ADMIN, permissions: ["power", "members"] };
		// Sent by the owner: always.
		expect(
			inviterMayStillInvite(OWNER, null, { ...invite, invitedBy: OWNER })
		).toBe(true);
		// Sent by a member who still holds all of it.
		expect(
			inviterMayStillInvite(
				OWNER,
				{ permissions: ["members", "power"], userId: ADMIN },
				invite
			)
		).toBe(true);
		// The sender lost one of the permissions, or `members` itself.
		expect(
			inviterMayStillInvite(
				OWNER,
				{ permissions: ["members"], userId: ADMIN },
				invite
			)
		).toBe(false);
		expect(
			inviterMayStillInvite(
				OWNER,
				{ permissions: ["power"], userId: ADMIN },
				{ invitedBy: ADMIN, permissions: ["power"] }
			)
		).toBe(false);
		// The sender is no longer a member, or the row is someone else's.
		expect(inviterMayStillInvite(OWNER, null, invite)).toBe(false);
		expect(
			inviterMayStillInvite(
				OWNER,
				{ permissions: [...GRANTABLE_PERMISSIONS], userId: OTHER },
				invite
			)
		).toBe(false);
	});

	test("the activity entry names the role the request acted with", () => {
		expect(actorRole(OWNER_ACCESS)).toBe("owner");
		expect(actorRole(admin)).toBe("member");
		// The owner's own key with a narrow scope does not act as the owner.
		const narrowKey = apiKeyAccess(
			OWNER_ACCESS,
			{ ownerKey: true, permissions: ["members", "power"], serverIds: "*" },
			"s1"
		) as ServerAccess;
		expect(actorRole(narrowKey)).toBe("member");
	});
});

describe("old clients and API keys", () => {
	const legacyPermissions = PERMISSIONS.filter((p) => p !== "members");
	const legacyFull: ApiKeyScope = {
		ownerKey: true,
		permissions: [...legacyPermissions],
		serverIds: "*",
	};

	test("an owner key stored before members existed stays an owner key", () => {
		// Without the upgrade it would silently lose owner access.
		expect(apiKeyAccess(OWNER_ACCESS, legacyFull, "s1")).not.toBe(OWNER_ACCESS);
		const scope = keyScope({ metadata: { scope: legacyFull } });
		expect(scope?.permissions).toEqual([...PERMISSIONS]);
		expect(apiKeyAccess(OWNER_ACCESS, scope as ApiKeyScope, "s1")).toBe(
			OWNER_ACCESS
		);
		// Metadata stored as JSON text reads the same.
		expect(
			keyScope({ metadata: JSON.stringify({ scope: legacyFull }) })?.permissions
		).toContain("members");
	});

	test("a key written now is read exactly as stored", () => {
		const stamped = keyScope({
			metadata: {
				permissionsVersion: SCOPE_PERMISSIONS_VERSION,
				scope: legacyFull,
			},
		}) as ApiKeyScope;
		expect(stamped.permissions).not.toContain("members");
		const access = apiKeyAccess(OWNER_ACCESS, stamped, "s1") as ServerAccess;
		expect(access.role).toBe("member");
		expect(access.permissions).not.toContain("members");
	});

	test("narrow and non owner legacy keys gain nothing", () => {
		const narrow: ApiKeyScope = {
			ownerKey: true,
			permissions: ["console.read", "billing"],
			serverIds: "*",
		};
		expect(upgradeLegacyScope(narrow, false)).toBe(narrow);
		const allGrantable: ApiKeyScope = {
			ownerKey: false,
			permissions: [...legacyPermissions],
			serverIds: "*",
		};
		expect(upgradeLegacyScope(allGrantable, false)).toBe(allGrantable);
		expect(
			keyScope({ metadata: { scope: allGrantable } })?.permissions
		).not.toContain("members");
	});

	test("access frames reach old clients without members", () => {
		const frame = {
			access: member("members", "power"),
			type: "access",
		} as Extract<ServerSocketMessage, { type: "access" }>;
		expect(accessFrameForClient(frame, new Set(CLIENT_CAPABILITIES))).toBe(
			frame
		);
		const old = accessFrameForClient(
			frame,
			parseClientCapabilities("plans-v5")
		) as typeof frame;
		expect(old.access).toEqual({ permissions: ["power"], role: "member" });
		const removed = { access: null, type: "access" } as typeof frame;
		expect(accessFrameForClient(removed, new Set())).toBe(removed);
	});

	test("server frames reach old clients without members", () => {
		const server = { id: "s1", pendingPlanId: null, planId: "ember" };
		const frame = { server, type: "server" } as unknown as ServerSocketMessage;
		const old = filterFrame(
			frame,
			member("members", "power"),
			parseClientCapabilities("plans-v5")
		) as { server: { access: ServerAccess } };
		expect(old.server.access.permissions).toEqual(["power"]);
		const current = filterFrame(frame, member("members", "power")) as {
			server: { access: ServerAccess };
		};
		expect(current.server.access.permissions).toEqual(["power", "members"]);
	});
});

describe("ownership transfer: billing decides", () => {
	const free = {
		billing: {
			checkoutId: null,
			mode: "free" as const,
			polarCustomerId: null,
			staticIpCheckoutId: null,
			staticIpSubscriptionId: null,
			subscriptionId: null,
		},
		trial: null,
	};
	const refusal = (
		mode: BillingMode,
		server: Parameters<typeof transferBillingDecision>[1]
	) => {
		const decision = transferBillingDecision(mode, server);
		return decision.allowed ? null : decision.reason;
	};

	test("billing off and nothing bound to a payer: allowed", () => {
		const decision = transferBillingDecision("disabled", free);
		expect(decision.allowed).toBe(true);
		// The update that changes the owner repeats these conditions.
		expect(decision.allowed && decision.filter).toEqual({
			"billing.checkoutId": null,
			"billing.mode": "free",
			"billing.pendingMeter": null,
			"billing.pendingUpgradePlanId": null,
			"billing.polarCustomerId": null,
			"billing.staticIpCheckoutId": null,
			"billing.staticIpSubscriptionId": null,
			"billing.subscriptionId": null,
			"billing.vmRoundUps.0": { $exists: false },
			suspendedAt: null,
			"trial.active": { $ne: true },
		});
		expect(transferBillingDecision("disabled", {}).allowed).toBe(true);
	});

	test("subscription billing: refused with a clear message", () => {
		const decision = transferBillingDecision("subscription", {
			billing: { ...free.billing, mode: "subscription", subscriptionId: "sub" },
		});
		expect(decision.allowed).toBe(false);
		expect(!decision.allowed && decision.message).toContain(
			"owner's subscription"
		);
		// Also a free looking server while the platform sells subscriptions.
		expect(refusal("subscription", free)).toBe("subscription");
		// Also a subscription server after the platform turned billing off.
		expect(
			refusal("disabled", {
				billing: { ...free.billing, mode: "subscription" },
			})
		).toBe("subscription");
	});

	test("usage billing: refused", () => {
		expect(refusal("usage", free)).toBe("usage");
		expect(
			refusal("usage", { billing: { ...free.billing, mode: "usage" } })
		).toBe("usage");
		expect(
			refusal("disabled", { billing: { ...free.billing, mode: "usage" } })
		).toBe("usage");
	});

	test("a free trial server: refused in every mode", () => {
		for (const mode of ["disabled", "subscription", "usage"] as const) {
			expect(refusal(mode, { ...free, trial: { active: true } })).toBe("trial");
		}
		// An ended trial does not block by itself.
		expect(refusal("disabled", { ...free, trial: { active: false } })).toBeNull();
	});

	test("billing off but a payer is still recorded: refused", () => {
		for (const field of [
			"subscriptionId",
			"staticIpSubscriptionId",
			"polarCustomerId",
			"checkoutId",
			"staticIpCheckoutId",
		] as const) {
			expect(
				refusal("disabled", { billing: { ...free.billing, [field]: "x" } })
			).toBe("payer_bound");
		}
		// Usage that was metered but not billed yet still names the old owner.
		expect(
			refusal("disabled", {
				billing: {
					...free.billing,
					pendingMeter: {
						bucket: "2026-11-28T12",
						minutes: 5,
						planId: "ember",
						state: "running",
						userId: OWNER,
					} as never,
				},
			})
		).toBe("payer_bound");
		expect(
			refusal("disabled", {
				billing: {
					...free.billing,
					vmRoundUps: [{ id: "s1:vm:1", userId: OWNER } as never],
				},
			})
		).toBe("payer_bound");
		expect(
			refusal("disabled", {
				billing: { ...free.billing, pendingUpgradePlanId: "blaze" },
			})
		).toBe("payer_bound");
		// Locked for a missed payment.
		expect(
			refusal("disabled", { ...free, suspendedAt: new Date(0) })
		).toBe("payer_bound");
		// An empty list of round-ups binds nobody.
		expect(
			refusal("disabled", { billing: { ...free.billing, vmRoundUps: [] } })
		).toBeNull();
	});

	test("an unknown mode is refused, never guessed", () => {
		expect(refusal("prepaid" as BillingMode, free)).toBe("payer_bound");
		expect(
			refusal("disabled", {
				billing: { ...free.billing, mode: "prepaid" as "free" },
			})
		).toBe("payer_bound");
	});
});

describe("ownership transfer: states", () => {
	const now = new Date("2026-11-28T12:00:00.000Z");

	test("a new transfer expires like an invite", () => {
		const transfer = newTransfer(ADMIN, now);
		expect(transfer.toUserId).toBe(ADMIN);
		expect(transfer.startedAt).toEqual(now);
		expect(transfer.expiresAt.getTime() - now.getTime()).toBe(INVITE_TTL_MS);
	});

	test("pending until it expires; expired reads as none", () => {
		const transfer = newTransfer(ADMIN, now);
		const server = { ownershipTransfer: transfer };
		expect(pendingTransfer(server, now)).toBe(transfer);
		const lastMoment = new Date(transfer.expiresAt.getTime() - 1);
		expect(pendingTransfer(server, lastMoment)).toBe(transfer);
		expect(pendingTransfer(server, transfer.expiresAt)).toBeNull();
		expect(
			pendingTransfer(server, new Date(now.getTime() + 8 * 86_400_000))
		).toBeNull();
	});

	test("no transfer, a cleared one and a broken one read as none", () => {
		expect(pendingTransfer({}, now)).toBeNull();
		expect(pendingTransfer({ ownershipTransfer: null }, now)).toBeNull();
		expect(
			pendingTransfer({ ownershipTransfer: {} as never }, now)
		).toBeNull();
	});

	test("the typed name must match the server's name", () => {
		expect(nameConfirmed("My server", "My server")).toBe(true);
		expect(nameConfirmed("My server", "  My server ")).toBe(true);
		expect(nameConfirmed("My server", "my server")).toBe(false);
		expect(nameConfirmed("My server", "")).toBe(false);
		expect(nameConfirmed("", "")).toBe(false);
	});

	test("deleted and deleting servers cannot change owner", () => {
		expect(transferableStatus({ status: "active" })).toBe(true);
		expect(transferableStatus({ status: "hibernated" })).toBe(true);
		expect(transferableStatus({ status: "deleting" })).toBe(false);
		expect(transferableStatus({ status: "deleted" })).toBe(false);
	});

	test("after the owner changes, access follows the server document", () => {
		const before = { status: "active" as const, userId: OWNER };
		const after = { status: "active" as const, userId: ADMIN };
		const formerOwnerRow = {
			permissions: FORMER_OWNER_PERMISSIONS,
			userId: OWNER,
		};
		expect(accessForUser(before, null, OWNER)).toBe(OWNER_ACCESS);
		// The row written before the switch grants nothing extra to the owner.
		expect(accessForUser(before, formerOwnerRow, OWNER)).toBe(OWNER_ACCESS);
		expect(accessForUser(after, null, ADMIN)).toBe(OWNER_ACCESS);
		const former = accessForUser(after, formerOwnerRow, OWNER);
		expect(former?.role).toBe("member");
		// Every grantable permission, never billing or delete.
		expect(former?.permissions).toEqual([...GRANTABLE_PERMISSIONS]);
		expect(former?.permissions).not.toContain("billing");
		expect(former?.permissions).not.toContain("delete");
		// Without a row the old owner has no access at all.
		expect(accessForUser(after, null, OWNER)).toBeNull();
	});

	test("the DTO names both sides", () => {
		const transfer = newTransfer(ADMIN, now);
		expect(
			toTransferDto(
				transfer,
				{
					id: OWNER,
					user: { email: "o@x.test", id: OWNER, image: null, name: "Olive" },
				},
				{ email: "a@x.test", id: ADMIN, image: null, name: "Ada" }
			)
		).toEqual({
			expiresAt: transfer.expiresAt.toISOString(),
			fromName: "Olive",
			fromUserId: OWNER,
			startedAt: now.toISOString(),
			toEmail: "a@x.test",
			toName: "Ada",
			toUserId: ADMIN,
		});
	});

	test("the email escapes names and says nothing changes until accepted", () => {
		const email = transferEmail({
			ownerName: "<b>Olive</b>",
			serverName: "Sur<vival",
			to: "a@x.test",
			url: "https://app.test/servers/s1/settings",
		});
		expect(email.to).toBe("a@x.test");
		expect(email.html).not.toContain("<b>Olive</b>");
		expect(email.html).toContain("Sur&lt;vival");
		expect(email.text).toContain("Nothing changes until you accept");
	});
});
