import type { WalletChargeDto, WalletDto } from "@alchemy/shared/credits";

/**
 * Words of Account > Credits, from the wallet answer (`GET /api/wallet`,
 * `GET /api/wallet/charges`). Pure, so the tests pin every state.
 * One credit is one US cent.
 */

const NUMBER = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const USD = new Intl.NumberFormat("en-US", {
	currency: "USD",
	style: "currency",
});

/** "1,250 credits", "1 credit". */
export function creditsText(credits: number): string {
	return `${NUMBER.format(credits)} ${credits === 1 ? "credit" : "credits"}`;
}

/** "US$12.50": what a number of credits is worth (1 credit = 1 cent). */
export function creditsValueText(credits: number): string {
	return `US${USD.format(credits / 100)}`;
}

export type WalletTone = "ok" | "warn";

export interface WalletSummary {
	/** The big line: the balance, or why there is none. */
	headline: string;
	/** One sentence under it; null when there is nothing to add. */
	note: string | null;
	tone: WalletTone;
}

/** What the balance card says for a wallet, by its state. */
export function walletSummary(wallet: WalletDto): WalletSummary {
	const spendable = wallet.spendableCredits ?? 0;
	switch (wallet.state) {
		case "off":
			return {
				headline: "Billing is off on this site",
				note: "Nothing is charged, so there are no credits to show.",
				tone: "ok",
			};
		case "empty":
			return {
				headline: creditsText(spendable),
				note: "Not enough credits to ask Alchemy. Anything paid with credits stops until you add more.",
				tone: "warn",
			};
		case "owed":
			return {
				headline: `You owe ${creditsText(wallet.owedCredits)}`,
				note: "Spending credits is paused until this is paid.",
				tone: "warn",
			};
		case "unavailable":
			return {
				headline: "Your balance can't be read right now",
				note: "Spending credits is paused until it can. Try again in a few minutes.",
				tone: "warn",
			};
		case "ok":
			return {
				headline: creditsText(spendable),
				note: `Worth ${creditsValueText(spendable)}. One credit is one US cent.`,
				tone: "ok",
			};
		default:
			// A state this app does not know yet: show the number, if any.
			return {
				headline:
					wallet.spendableCredits === null
						? "Your balance can't be shown here"
						: creditsText(wallet.spendableCredits),
				note: null,
				tone: "ok",
			};
	}
}

/**
 * Lines under the balance: credits held by answers still running and
 * charges Polar has not counted yet. Empty when both are 0 or billing is off.
 */
export function walletDetails(wallet: WalletDto): string[] {
	if (!wallet.billingEnabled) {
		return [];
	}
	const lines: string[] = [];
	if (wallet.heldCredits > 0) {
		lines.push(
			`${creditsText(wallet.heldCredits)} held for answers that are still running.`
		);
	}
	if (wallet.pendingCredits > 0) {
		lines.push(
			`${creditsText(wallet.pendingCredits)} of recent charges not counted in the balance yet.`
		);
	}
	return lines;
}

/** Short name of what a charge paid for, by its kind. */
export function chargeKindText(kind: string): string {
	switch (kind) {
		case "ai":
			return "Ask Alchemy";
		case "addon":
			return "Add-on";
		case "purchase":
			return "Purchase";
		case "flex":
			return "Flex hours";
		default:
			return "Charge";
	}
}

/** "−12 credits": a charge as the list shows it. */
export function chargeAmountText(charge: Pick<WalletChargeDto, "credits">) {
	return `−${creditsText(charge.credits)}`;
}
