import { describe, expect, test } from "bun:test";
import type { BillingMode } from "@alchemy/shared/billing-mode";
import {
	GRANTABLE_PERMISSIONS,
	INVITE_TTL_MS,
	OWNER_ACCESS,
} from "@alchemy/shared/permissions";
import { transferEmail } from "../src/lib/email";
import { accessForUser } from "../src/services/access";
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
 * Ownership transfer rules that need no database: who billing lets
 * receive a server, and how a pending transfer ages. The routes are
 * covered by `members-transfer-mongo.test.ts`.
 */

const OWNER = "u-owner";
const ADMIN = "u-admin";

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
		expect(
			refusal("disabled", { ...free, trial: { active: false } })
		).toBeNull();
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
		expect(refusal("disabled", { ...free, suspendedAt: new Date(0) })).toBe(
			"payer_bound"
		);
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
		expect(pendingTransfer({ ownershipTransfer: {} as never }, now)).toBeNull();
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
