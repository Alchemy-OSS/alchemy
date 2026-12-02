import { describe, expect, test } from "bun:test";
import {
	ADDON_CREDITS_GRACE_DAYS,
	ADDON_PRICES,
} from "@alchemy/shared/addon-prices";
import type { ApiKeyScope } from "@alchemy/shared/api-keys";
import { isPriorityMarked } from "@alchemy/shared/priority-support";

import { AddonChangeLock, memoryLockClaims } from "../src/addons/change-lock";
import type { AddonBillingState } from "../src/addons/plan-billing";
import type { Wallet, WalletDebitResult } from "../src/addons/wallet";
import { ApiHttpError } from "../src/lib/errors";
import { assertCanManageAccountAddon } from "../src/routes/priority-support";
import type {
	AccountAddonRecord,
	AccountAddonStore,
} from "../src/services/account-addons";
import {
	listPriorityAccounts,
	PrioritySupportService,
} from "../src/services/priority-support";
import { AccountAddonBillingState } from "../src/services/priority-support-billing";

const PRICE = ADDON_PRICES["priority-support"].monthlyCents;
const USER = "u-1";
const START = new Date("2027-01-31T10:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

/** The status and code a call refuses with. */
async function refusal(run: () => unknown): Promise<string> {
	try {
		await run();
	} catch (error) {
		expect(error).toBeInstanceOf(ApiHttpError);
		return `${(error as ApiHttpError).status} ${(error as ApiHttpError).code}`;
	}
	throw new Error("expected a refusal");
}

/** Account add-on records in memory, marked by the shared rule. */
class MemoryAccountAddonStore implements AccountAddonStore {
	readonly rows = new Map<string, AccountAddonRecord>();

	find(userId: string, addonId: string) {
		const row = this.rows.get(`${userId}:${addonId}`);
		return Promise.resolve(row ? { ...row } : null);
	}

	listMarked(addonId: string, now: Date) {
		return Promise.resolve(
			[...this.rows.values()].filter(
				(row) => row.addonId === addonId && isPriorityMarked(row, now)
			)
		);
	}

	async markedAmong(addonId: string, userIds: readonly string[], now: Date) {
		const marked = await this.listMarked(addonId, now);
		return new Set(
			marked.map((row) => row.userId).filter((id) => userIds.includes(id))
		);
	}

	save(record: AccountAddonRecord) {
		this.rows.set(`${record.userId}:${record.addonId}`, { ...record });
		return Promise.resolve();
	}
}

/** A wallet with a balance; the same idempotency key never charges twice. */
class FakeWallet implements Wallet {
	balanceCents: number;
	readonly debits: number[] = [];
	private readonly keys = new Set<string>();

	constructor(balanceCents: number) {
		this.balanceCents = balanceCents;
	}

	balance() {
		return Promise.resolve(this.balanceCents);
	}

	debit(
		_accountId: string,
		cents: number,
		key: string
	): Promise<WalletDebitResult> {
		if (this.keys.has(key)) {
			return Promise.resolve({ ok: true });
		}
		if (cents > this.balanceCents) {
			return Promise.resolve({ ok: false, reason: "insufficient" });
		}
		this.keys.add(key);
		this.balanceCents -= cents;
		this.debits.push(cents);
		return Promise.resolve({ ok: true });
	}

	refund() {
		return Promise.resolve();
	}
}

function setup(
	options: {
		billingEnabled?: boolean;
		offered?: boolean;
		trialOnly?: boolean;
		wallet?: Wallet;
	} = {}
) {
	const clock = { now: START };
	const store = new MemoryAccountAddonStore();
	const service = new PrioritySupportService({
		billingEnabled: options.billingEnabled ?? false,
		lock: new AddonChangeLock(memoryLockClaims()),
		now: () => clock.now,
		offered: () => options.offered ?? true,
		store,
		trialOnly: () => Promise.resolve(options.trialOnly ?? false),
		...(options.wallet ? { wallet: options.wallet } : {}),
	});
	const marked = async () =>
		(await store.markedAmong("priority-support", [USER], clock.now)).has(USER);
	return { clock, marked, service, store };
}

describe("priority support paid with the plan", () => {
	test("with billing off it switches on and marks the account; off ends the mark now", async () => {
		const { marked, service } = setup();
		expect(await service.status(USER)).toEqual({
			marked: false,
			offered: true,
			on: false,
			paidUntil: null,
			payWith: null,
		});
		expect(await service.enable(USER, "plan")).toMatchObject({
			marked: true,
			on: true,
			paidUntil: null,
			payWith: "plan",
		});
		expect(await marked()).toBe(true);
		expect(await service.disable(USER)).toMatchObject({
			marked: false,
			on: false,
		});
		expect(await marked()).toBe(false);
	});

	test("with billing on it is refused (no account plan to bill) and nothing is recorded", async () => {
		const { service, store } = setup({ billingEnabled: true });
		expect(await refusal(() => service.enable(USER, "plan"))).toBe(
			"503 addon_billing_unavailable"
		);
		expect(store.rows.size).toBe(0);
	});
});

describe("priority support paid with credits", () => {
	test("is refused while the wallet is not connected", async () => {
		const { marked, service, store } = setup();
		expect(await refusal(() => service.enable(USER, "credits"))).toBe(
			"503 wallet_unavailable"
		);
		expect(store.rows.size).toBe(0);
		expect(await marked()).toBe(false);
	});

	test("is refused without enough credits for the first month", async () => {
		const { service, store } = setup({ wallet: new FakeWallet(PRICE - 1) });
		expect(await refusal(() => service.enable(USER, "credits"))).toBe(
			"402 wallet_insufficient"
		);
		expect(store.rows.size).toBe(0);
	});

	test("marks the account while paid; a lapse ends the mark at the end of the last paid month", async () => {
		const wallet = new FakeWallet(PRICE * 2);
		const { clock, marked, service } = setup({ wallet });
		const on = await service.enable(USER, "credits");
		expect(on).toMatchObject({ marked: true, on: true, payWith: "credits" });
		expect(on.paidUntil).toBe("2027-02-28T10:00:00.000Z");
		expect(wallet.debits).toEqual([PRICE]);

		// The second month is paid at renewal and moves the paid period.
		clock.now = new Date("2027-02-28T10:00:00Z");
		await service.payment.renewDue(() => Promise.resolve());
		expect(wallet.debits).toEqual([PRICE, PRICE]);
		expect((await service.status(USER)).paidUntil).toBe(
			"2027-03-31T10:00:00.000Z"
		);
		expect(await marked()).toBe(true);

		// Too few credits for the third month: the mark ends with March.
		clock.now = new Date("2027-03-31T10:00:00Z");
		await service.payment.renewDue(() => Promise.resolve());
		expect(wallet.debits).toHaveLength(2);
		expect(await service.status(USER)).toMatchObject({
			marked: false,
			on: true,
		});
		expect(await marked()).toBe(false);

		// The grace period ends unpaid: the add-on is removed.
		clock.now = new Date(
			clock.now.getTime() + (ADDON_CREDITS_GRACE_DAYS + 1) * DAY
		);
		const removed: string[] = [];
		await service.payment.renewDue((subscription) => {
			removed.push(subscription.addonId);
			return Promise.resolve();
		});
		expect(removed).toEqual(["priority-support"]);
		expect(await service.status(USER)).toMatchObject({
			marked: false,
			on: false,
		});
	});

	test("a stop keeps the mark until the paid month ends and charges nothing more", async () => {
		const wallet = new FakeWallet(PRICE * 3);
		const { clock, marked, service } = setup({ wallet });
		await service.enable(USER, "credits");
		clock.now = new Date(START.getTime() + 10 * DAY);
		expect(await service.disable(USER)).toMatchObject({
			marked: true,
			on: false,
			paidUntil: "2027-02-28T10:00:00.000Z",
		});
		clock.now = new Date("2027-02-28T10:00:00Z");
		await service.payment.renewDue(() => Promise.resolve());
		expect(wallet.debits).toEqual([PRICE]);
		expect(await marked()).toBe(false);
	});

	test("switching on again inside a paid month continues it without a second charge", async () => {
		const wallet = new FakeWallet(PRICE * 3);
		const { clock, service } = setup({ wallet });
		await service.enable(USER, "credits");
		clock.now = new Date(START.getTime() + 5 * DAY);
		await service.disable(USER);
		clock.now = new Date(START.getTime() + 6 * DAY);
		expect(await service.enable(USER, "credits")).toMatchObject({
			marked: true,
			on: true,
			paidUntil: "2027-02-28T10:00:00.000Z",
		});
		expect(wallet.debits).toEqual([PRICE]);
		// It renews on its usual date again.
		clock.now = new Date("2027-02-28T10:00:00Z");
		await service.payment.renewDue(() => Promise.resolve());
		expect(wallet.debits).toEqual([PRICE, PRICE]);
	});
});

describe("priority support refusals", () => {
	test("is refused while the catalog does not sell it", async () => {
		const { service } = setup({ offered: false });
		expect(await refusal(() => service.enable(USER, "plan"))).toBe(
			"409 addon_not_offered"
		);
		expect((await service.status(USER)).offered).toBe(false);
	});

	test("is refused for an account with only trial servers", async () => {
		const { service, store } = setup({ trialOnly: true });
		expect(await refusal(() => service.enable(USER, "plan"))).toBe(
			"409 addon_not_offered"
		);
		expect(store.rows.size).toBe(0);
	});

	test("switching on twice the same way charges once; another way is refused", async () => {
		const wallet = new FakeWallet(PRICE * 3);
		const { service } = setup({ wallet });
		await service.enable(USER, "credits");
		expect(await service.enable(USER, "credits")).toMatchObject({ on: true });
		expect(wallet.debits).toEqual([PRICE]);
		expect(await refusal(() => service.enable(USER, "plan"))).toBe(
			"409 addon_already_on"
		);
	});

	test("switching off an account that never had it changes nothing", async () => {
		const { service, store } = setup();
		expect(await service.disable(USER)).toMatchObject({
			marked: false,
			on: false,
		});
		expect(store.rows.size).toBe(0);
	});
});

describe("the operators' list", () => {
	test("lists only accounts marked now, with their name and e-mail", async () => {
		const store = new MemoryAccountAddonStore();
		const base = { addonId: "priority-support", since: START } as const;
		await store.save({
			...base,
			paidUntil: null,
			payWith: "plan",
			status: "on",
			userId: "marked",
		});
		await store.save({
			...base,
			paidUntil: new Date(START.getTime() - DAY),
			payWith: "credits",
			status: "on",
			userId: "lapsed",
		});
		await store.save({
			...base,
			paidUntil: null,
			payWith: "plan",
			status: "off",
			userId: "stopped",
		});
		const users = (ids: readonly string[]) =>
			Promise.resolve(
				new Map(
					ids
						.filter((id) => id === "marked")
						.map(
							(id) => [id, { email: "a@example.test", name: "Ada" }] as const
						)
				)
			);
		expect(await listPriorityAccounts(store, users, START)).toEqual({
			accounts: [
				{
					email: "a@example.test",
					name: "Ada",
					paidUntil: null,
					payWith: "plan",
					since: START.toISOString(),
					userId: "marked",
				},
			],
		});
	});
});

describe("who may switch it", () => {
	const key = (scope: Partial<ApiKeyScope>): ApiKeyScope => ({
		ownerKey: true,
		permissions: ["settings", "billing"],
		serverIds: "*",
		...scope,
	});

	test("a session may; an API key needs an owner key on every server with settings and billing", () => {
		expect(() => assertCanManageAccountAddon(null)).not.toThrow();
		expect(() => assertCanManageAccountAddon(key({}))).not.toThrow();
		expect(() =>
			assertCanManageAccountAddon(key({ serverIds: ["s-1"] }))
		).toThrow(ApiHttpError);
		expect(() => assertCanManageAccountAddon(key({ ownerKey: false }))).toThrow(
			ApiHttpError
		);
		expect(() =>
			assertCanManageAccountAddon(key({ permissions: ["settings"] }))
		).toThrow(ApiHttpError);
	});
});

describe("account billing state", () => {
	test("passes server add-ons to the server record and lets account add-ons stop", async () => {
		const calls: [string | null, number][] = [];
		const servers: AddonBillingState = {
			setUnits: (payer, _addonId, units) => {
				calls.push([payer.serverId, units]);
				return Promise.resolve();
			},
		};
		const state = new AccountAddonBillingState(true, servers);
		await state.setUnits(
			{ accountId: USER, serverId: "s-1" },
			"database-mysql",
			2
		);
		expect(calls).toEqual([["s-1", 2]]);
		await state.setUnits(
			{ accountId: USER, serverId: null },
			"priority-support",
			0
		);
		expect(calls).toHaveLength(1);
	});
});
