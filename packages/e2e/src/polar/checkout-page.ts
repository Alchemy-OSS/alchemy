import { expect, type Locator, type Page } from "@playwright/test";

import type { Checkout, PolarSandbox } from "./api";

/**
 * Pays on Polar's hosted checkout page with Stripe's test card. The fields and
 * the address are the ones Polar's own browser tests use
 * (polarsource/polar, clients/apps/web/e2e/utils/checkout.ts).
 */

const CHECKOUT_PAGE = /polar\.sh\/checkout\//;
const SUCCESS_PAGE = /\/success\?/;
const CARD = { cvc: "123", expiry: "1234", number: "4242424242424242" };
const ADDRESS = {
	city: "San Francisco",
	country: { code: "US", name: "United States" },
	line1: "548 Market St",
	postalCode: "94104",
	state: { code: "US-CA", name: "California" },
};
const BUYER_NAME = "E2E Tester";
const SAVE_MS = 5000;
const FIELD_MS = 60_000;
const PAY_MS = 150_000;
/** Polar allows one confirmation per address in this time. */
const CONFIRMATION_INTERVAL_MS = 10_000;
const NOT_DIGITS = /\D/g;

let lastConfirmation = 0;

/** GitHub hides it in the log: a failure may print the page's address. */
function mask(value: string | null | undefined): void {
	if (value && process.env.GITHUB_ACTIONS) {
		process.stdout.write(`\n::add-mask::${value}\n`);
	}
}

type Saved = (checkout: Checkout) => boolean;

class CheckoutForm {
	private readonly id: string;
	private readonly page: Page;
	private readonly polar: PolarSandbox;

	constructor(page: Page, polar: PolarSandbox, id: string) {
		this.id = id;
		this.page = page;
		this.polar = polar;
	}

	private async expectSaved(saved: Saved): Promise<void> {
		await expect
			.poll(async () => saved(await this.polar.checkout(this.id)), {
				timeout: SAVE_MS,
			})
			.toBe(true);
	}

	/** Leaving a field saves it, which redraws the form: try until it holds. */
	private async fill(
		field: Locator,
		value: string,
		saved: Saved
	): Promise<void> {
		await expect(async () => {
			await field.fill(value);
			await this.page.keyboard.press("Tab");
			await this.expectSaved(saved);
		}).toPass({ timeout: FIELD_MS });
	}

	/** By its full name: typed, "United States" can land on another "United". */
	private async choose(
		testId: string,
		name: string,
		saved: Saved
	): Promise<void> {
		const trigger = this.page.getByTestId(testId);
		await expect(async () => {
			await this.page.keyboard.press("Escape");
			await trigger.click();
			await this.page.getByRole("listbox").waitFor({ timeout: SAVE_MS });
			const option = this.page.getByRole("option", { exact: true, name });
			await option.press("Enter", { timeout: SAVE_MS });
			await this.expectSaved(saved);
		}).toPass({ timeout: FIELD_MS });
	}

	private input(autocomplete: string): Locator {
		return this.page.locator(`input[autocomplete="${autocomplete}"]`);
	}

	private async card(name: keyof typeof CARD): Promise<void> {
		const field = this.page
			.frameLocator('iframe[title="Secure payment input frame"]')
			.locator(`input[name="${name}"]`);
		await expect(async () => {
			await field.fill(CARD[name]);
			const typed = (await field.inputValue()).replace(NOT_DIGITS, "");
			expect(typed).toBe(CARD[name]);
		}).toPass({ timeout: FIELD_MS });
	}

	async fillAll(): Promise<void> {
		await this.fill(
			this.page.getByRole("textbox", { name: "Cardholder name" }),
			BUYER_NAME,
			(checkout) => checkout.customer_name === BUYER_NAME
		);
		const { customer_billing_address: known } = await this.polar.checkout(
			this.id
		);
		if (known?.country !== ADDRESS.country.code) {
			await this.choose(
				"billing-country",
				ADDRESS.country.name,
				({ customer_billing_address: saved }) =>
					saved?.country === ADDRESS.country.code
			);
		}
		await this.fill(
			this.input("billing address-line1"),
			ADDRESS.line1,
			({ customer_billing_address: saved }) => saved?.line1 === ADDRESS.line1
		);
		await this.fill(
			this.input("billing postal-code"),
			ADDRESS.postalCode,
			({ customer_billing_address: saved }) =>
				saved?.postal_code === ADDRESS.postalCode
		);
		await this.fill(
			this.input("billing address-level2"),
			ADDRESS.city,
			({ customer_billing_address: saved }) => saved?.city === ADDRESS.city
		);
		await this.choose(
			"billing-state",
			ADDRESS.state.name,
			({ customer_billing_address: saved }) =>
				saved?.state === ADDRESS.state.code
		);
		await this.card("number");
		await this.card("expiry");
		await this.card("cvc");
	}
}

/** The checkout open in `page` is Polar's own page. */
export async function expectPolarPage(page: Page): Promise<string> {
	await page.waitForURL(CHECKOUT_PAGE, { waitUntil: "commit" });
	const secret = new URL(page.url()).pathname.split("/").at(-1) ?? "";
	mask(secret);
	await expect(page.locator('form button[type="submit"]')).toBeVisible({
		timeout: FIELD_MS,
	});
	return secret;
}

/** Pays the checkout open in `page`, until Polar sends the buyer back to us. */
export async function pay(page: Page, polar: PolarSandbox): Promise<void> {
	const checkout = await polar.checkoutBySecret(await expectPolarPage(page));
	if (checkout.is_payment_form_required) {
		await new CheckoutForm(page, polar, checkout.id).fillAll();
	}
	const submit = page.locator('form button[type="submit"]');
	await expect(submit).toBeEnabled({ timeout: FIELD_MS });
	const wait = lastConfirmation + CONFIRMATION_INTERVAL_MS - Date.now();
	await page.waitForTimeout(Math.max(0, wait));
	lastConfirmation = Date.now();
	await submit.click();
	await page.waitForURL(SUCCESS_PAGE, { timeout: PAY_MS, waitUntil: "commit" });
	mask(new URL(page.url()).searchParams.get("customer_session_token"));
	// "confirmed" is a payment still on its way.
	await expect
		.poll(async () => (await polar.checkout(checkout.id)).status, {
			message: "the checkout at Polar",
			timeout: PAY_MS,
		})
		.toBe("succeeded");
}
