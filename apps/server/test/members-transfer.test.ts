import { describe, expect, test } from "bun:test";
import type { BillingMode } from "@alchemy/shared/billing-mode";
import {
	GRANTABLE_PERMISSIONS,
	INVITE_TTL_MS,
	OWNER_ACCESS,
} from "@alchemy/shared/permissions";
import { newFlexLedger } from "../src/flex/ledger";
import { transferEmail } from "../src/lib/email";
import { accessForUser } from "../src/services/access";
import {
	FORMER_OWNER_PERMISSIONS,
	hasAddonSubscriptions,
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
		expect(decision.allowed && decision.payment).toBe("none");
		// The update that changes the owner repeats these conditions.
		expect(decision.allowed && decision.filter).toEqual({
			"billing.checkoutId": null,
			"billing.flex": null,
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

	test("a Flex server stays: its hours come out of its owner's credits (#302)", () => {
		const flex = newFlexLedger("flex-8-eu", new Date());
		const server = { billing: { flex, mode: "free" as const }, trial: null };
		for (const mode of ["disabled", "subscription"] as const) {
			expect(refusal(mode, server)).toBe("flex");
		}
	});

	const paid = (mode: "subscription" | "usage") => ({
		billing: {
			...free.billing,
			mode,
			polarCustomerId: "cus-owner",
			subscriptionId: "sub-owner",
		},
		status: "active",
		trial: null,
	});

	test("subscription billing: the new owner pays, add-ons must be off", () => {
		const decision = transferBillingDecision(
			"subscription",
			paid("subscription")
		);
		expect(decision.allowed && decision.payment).toBe("subscription");
		// The switch repeats the binding and that no add-on is on.
		expect(decision.allowed && decision.filter).toMatchObject({
			"billing.mode": "subscription",
			"billing.staticIpSubscriptionId": null,
			"billing.subscriptionId": "sub-owner",
			"planAddons.memorySubscriptionId": null,
			"planAddons.serversCheckoutId": null,
		});
		for (const addon of [
			{
				billing: {
					...paid("subscription").billing,
					staticIpSubscriptionId: "ip",
				},
			},
			{ planAddons: { memorySubscriptionId: "mem" } },
			{ planAddons: { serversCheckoutId: "chk" } },
		]) {
			expect(
				refusal("subscription", { ...paid("subscription"), ...addon })
			).toBe("addons");
		}
		// A complimentary server on a billed platform moves without a payment.
		const complimentary = transferBillingDecision("subscription", free);
		expect(complimentary.allowed && complimentary.payment).toBe("none");
		// A subscription server after the platform turned billing off.
		expect(refusal("disabled", paid("subscription"))).toBe("payer_bound");
	});

	test("a plan difference still to be invoiced waits for the next invoice (#229)", () => {
		const until = new Date(Date.now() + 86_400_000);
		const changed = (planDifference: {
			subscriptionId: string;
			until: Date;
		}) => ({
			...paid("subscription"),
			billing: { ...paid("subscription").billing, planDifference },
		});
		const waiting = { subscriptionId: "sub-owner", until };
		expect(refusal("subscription", changed(waiting))).toBe("plan_difference");
		// Invoiced meanwhile, or of a subscription from before: nothing waits.
		const passed = { ...waiting, until: new Date(Date.now() - 1000) };
		const decision = transferBillingDecision("subscription", changed(passed));
		// The switch repeats it: a plan change after the offer stops it.
		expect(decision.allowed && decision.filter).toMatchObject({
			"billing.planDifference.until": passed.until,
		});
		expect(
			refusal(
				"subscription",
				changed({ ...waiting, subscriptionId: "sub-before" })
			)
		).toBeNull();
	});

	test("usage billing: the new owner pays, hourly add-ons move along", () => {
		const decision = transferBillingDecision("usage", {
			...paid("usage"),
			billing: { ...paid("usage").billing, staticIpSubscriptionId: "ip" },
		});
		expect(decision.allowed && decision.payment).toBe("usage");
		expect(decision.allowed && decision.filter).toMatchObject({
			"billing.subscriptionId": "sub-owner",
		});
		expect(refusal("disabled", paid("usage"))).toBe("payer_bound");
		// A server billed in another mode than the platform's.
		expect(refusal("usage", paid("subscription"))).toBe("payer_bound");
	});

	test("a paid server that is unpaid, changing plan or an extra: refused", () => {
		for (const mode of ["subscription", "usage"] as const) {
			const server = paid(mode);
			expect(
				refusal(mode, {
					...server,
					billing: { ...server.billing, subscriptionId: null },
				})
			).toBe("unpaid");
			expect(refusal(mode, { ...server, status: "pending_payment" })).toBe(
				"unpaid"
			);
			expect(refusal(mode, { ...server, suspendedAt: new Date(0) })).toBe(
				"unpaid"
			);
			expect(refusal(mode, { ...server, pendingPlanId: "blaze" })).toBe(
				"plan_change"
			);
			expect(
				refusal(mode, {
					...server,
					billing: { ...server.billing, pendingUpgradePlanId: "blaze" },
				})
			).toBe("plan_change");
			expect(refusal(mode, { ...server, extraServerOf: "main" })).toBe(
				"extra_server"
			);
			expect(refusal(mode, { ...free, extraServerOf: "main" })).toBe(
				"extra_server"
			);
		}
		// Billing off: an extra server is just a free server.
		expect(refusal("disabled", { ...free, extraServerOf: "main" })).toBeNull();
	});

	test("add-on subscriptions are detected on either document part", () => {
		expect(hasAddonSubscriptions(free)).toBe(false);
		expect(
			hasAddonSubscriptions({ planAddons: { memoryCheckoutId: "c" } })
		).toBe(true);
		expect(
			hasAddonSubscriptions({ billing: { staticIpCheckoutId: "c" } })
		).toBe(true);
		expect(hasAddonSubscriptions({ planAddons: { extraMemoryGb: 0 } })).toBe(
			false
		);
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
		// Each offer has its own id, which a transfer checkout names.
		expect(transfer.id).toBeString();
		expect(newTransfer(ADMIN, now).id).not.toBe(transfer.id);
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

	test("the email escapes names and says nothing changes until accepted", async () => {
		const email = await transferEmail({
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
