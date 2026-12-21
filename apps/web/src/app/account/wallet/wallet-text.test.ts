/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import type { WalletDto } from "@alchemy/shared/credits";

import {
	chargeAmountText,
	chargeKindText,
	creditsText,
	creditsValueText,
	walletDetails,
	walletSummary,
} from "./wallet-text";

const WALLET: WalletDto = {
	aiHoldCredits: 10,
	balanceCredits: 1250,
	billingEnabled: true,
	heldCredits: 0,
	owedCredits: 0,
	pendingCredits: 0,
	refreshedAt: "2026-12-19T00:00:00.000Z",
	spendableCredits: 1250,
	state: "ok",
};

/** Words the page must never use (no free offers, no hourly prices). */
const BANNED = /free|trial|per hour|hourly|\{\{|TODO|lorem/i;

describe("credits amounts", () => {
	test("counts credits with the right word", () => {
		expect(creditsText(1)).toBe("1 credit");
		expect(creditsText(0)).toBe("0 credits");
		expect(creditsText(1250)).toBe("1,250 credits");
		expect(creditsText(2.5)).toBe("2.5 credits");
	});

	test("one credit is one US cent", () => {
		expect(creditsValueText(1250)).toBe("US$12.50");
		expect(creditsValueText(1)).toBe("US$0.01");
	});
});

describe("walletSummary", () => {
	test("ok shows what can be spent and its worth", () => {
		const summary = walletSummary(WALLET);
		expect(summary.headline).toBe("1,250 credits");
		expect(summary.note).toContain("US$12.50");
		expect(summary.tone).toBe("ok");
	});

	test("empty, owed and unavailable warn", () => {
		const empty = walletSummary({
			...WALLET,
			spendableCredits: 3,
			state: "empty",
		});
		expect(empty.headline).toBe("3 credits");
		expect(empty.tone).toBe("warn");
		const owed = walletSummary({
			...WALLET,
			owedCredits: 40,
			spendableCredits: 0,
			state: "owed",
		});
		expect(owed.headline).toBe("You owe 40 credits");
		expect(owed.tone).toBe("warn");
		const unavailable = walletSummary({
			...WALLET,
			spendableCredits: null,
			state: "unavailable",
		});
		expect(unavailable.headline).toContain("can't be read");
		expect(unavailable.tone).toBe("warn");
	});

	test("billing off says so and lists no details", () => {
		const off: WalletDto = {
			...WALLET,
			balanceCredits: null,
			billingEnabled: false,
			heldCredits: 5,
			spendableCredits: null,
			state: "off",
		};
		expect(walletSummary(off).headline).toBe("Billing is off on this site");
		expect(walletDetails(off)).toEqual([]);
	});

	test("a state this app does not know still shows the number", () => {
		expect(walletSummary({ ...WALLET, state: "frozen" }).headline).toBe(
			"1,250 credits"
		);
		expect(
			walletSummary({ ...WALLET, spendableCredits: null, state: "frozen" })
				.headline
		).toBe("Your balance can't be shown here");
	});

	test("no state uses banned words", () => {
		for (const state of ["off", "ok", "empty", "owed", "unavailable", "x"]) {
			const summary = walletSummary({ ...WALLET, state });
			expect(`${summary.headline} ${summary.note ?? ""}`).not.toMatch(BANNED);
		}
	});
});

describe("walletDetails", () => {
	test("lists held and not yet counted credits only when there are some", () => {
		expect(walletDetails(WALLET)).toEqual([]);
		expect(
			walletDetails({ ...WALLET, heldCredits: 10, pendingCredits: 1 })
		).toEqual([
			"10 credits held for answers that are still running.",
			"1 credit of recent charges not counted in the balance yet.",
		]);
	});
});

describe("charges", () => {
	test("names each kind and shows the amount taken", () => {
		expect(chargeKindText("ai")).toBe("Ask Alchemy");
		expect(chargeKindText("addon")).toBe("Add-on");
		expect(chargeKindText("purchase")).toBe("Purchase");
		expect(chargeKindText("flex")).toBe("Flex hours");
		expect(chargeKindText("later-kind")).toBe("Charge");
		expect(chargeAmountText({ credits: 12 })).toBe("−12 credits");
	});
});
