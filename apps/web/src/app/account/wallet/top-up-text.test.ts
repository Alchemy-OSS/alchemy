/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { CREDITS_CONFIG } from "@alchemy/shared/credits-config";
import {
	AUTO_TOP_UP_PAUSE_REASONS,
	type AutoTopUpDto,
	AutoTopUpInputSchema,
} from "@alchemy/shared/credits-top-up";

import {
	type AutoTopUpDraft,
	autoTopUpDraft,
	autoTopUpInput,
	autoTopUpStatus,
	consentText,
	packText,
} from "./top-up-text";

const { packs: PACKS } = CREDITS_CONFIG;

const SAVED: AutoTopUpDto = {
	available: true,
	enabled: false,
	lastTopUpAt: null,
	monthlyCapCents: 5000,
	packId: "pack-1000",
	pausedReason: null,
	spentCents: 0,
	thresholdCredits: 200,
};

const DRAFT: AutoTopUpDraft = {
	...autoTopUpDraft(SAVED, [...PACKS]),
	consent: true,
	enabled: true,
};

/** Words the page must never use (no free offers, no hourly prices). */
const BANNED = /free|trial|per hour|hourly|\{\{|TODO|lorem/i;

function refusal(draft: AutoTopUpDraft): string {
	const result = autoTopUpInput(draft, SAVED, PACKS);
	return result.ok ? "" : result.message;
}

describe("packText", () => {
	test("names the credits and the price", () => {
		expect(packText({ credits: 1000, priceCents: 1000 })).toBe(
			"1,000 credits for US$10.00"
		);
	});
});

describe("auto top-up form", () => {
	test("starts off, with the saved numbers and no consent", () => {
		expect(autoTopUpDraft(SAVED, PACKS)).toEqual({
			consent: false,
			enabled: false,
			monthlyCapUsd: "50",
			packId: "pack-1000",
			thresholdCredits: "200",
		});
	});

	test("moves to a pack on sale when the saved one is gone", () => {
		const draft = autoTopUpDraft({ ...SAVED, packId: "gone" }, PACKS);
		expect(draft.packId).toBe("pack-1000");
	});

	test("builds an input the API takes", () => {
		const result = autoTopUpInput(DRAFT, SAVED, PACKS);
		expect(result).toEqual({
			input: {
				consent: true,
				enabled: true,
				monthlyCapCents: 5000,
				packId: "pack-1000",
				thresholdCredits: 200,
			},
			ok: true,
		});
		expect(
			AutoTopUpInputSchema.safeParse(result.ok ? result.input : null).success
		).toBe(true);
	});

	test("never turns on without the consent", () => {
		expect(refusal({ ...DRAFT, consent: false })).toContain("Agree");
	});

	test("refuses numbers outside the limits", () => {
		for (const monthlyCapUsd of ["", "9", "501", "12.5", "-20", "abc"]) {
			expect(refusal({ ...DRAFT, monthlyCapUsd })).toContain("monthly limit");
		}
		for (const thresholdCredits of ["", "49", "5001", "1e3"]) {
			expect(refusal({ ...DRAFT, thresholdCredits })).toContain("balance");
		}
	});

	test("the limit must cover one top-up", () => {
		expect(
			refusal({ ...DRAFT, monthlyCapUsd: "20", packId: "pack-2500" })
		).toContain("US$25.00");
	});

	test("turning it off needs nothing and keeps the saved numbers", () => {
		const off = { ...DRAFT, consent: false, enabled: false, monthlyCapUsd: "" };
		expect(autoTopUpInput(off, { ...SAVED, enabled: true }, PACKS)).toEqual({
			input: {
				enabled: false,
				monthlyCapCents: 5000,
				packId: "pack-1000",
				thresholdCredits: 200,
			},
			ok: true,
		});
	});
});

describe("auto top-up words", () => {
	const STATES: AutoTopUpDto[] = [
		SAVED,
		{ ...SAVED, enabled: true, spentCents: 1000 },
		...AUTO_TOP_UP_PAUSE_REASONS.map((pausedReason) => ({
			...SAVED,
			enabled: true,
			pausedReason,
		})),
		{ ...SAVED, enabled: true, pausedReason: "something_new" },
	];

	test("say what it spent and why it paused", () => {
		const [off, on, ...paused] = STATES.map(autoTopUpStatus);
		expect(off).toContain("off");
		expect(on).toContain("US$10.00 of US$50.00");
		for (const text of paused) {
			expect(text).toContain("Paused");
		}
		// Every reason the API knows has its own words.
		expect(new Set(paused).size).toBe(AUTO_TOP_UP_PAUSE_REASONS.length + 1);
	});

	test("the consent names the price, the tax, the limit and how it ends", () => {
		const text = consentText(DRAFT, PACKS);
		expect(text).toContain("US$10.00 plus tax");
		expect(text).toContain("up to US$50.00 a month");
		expect(text).toContain("turn this off");
		expect(consentText({ ...DRAFT, monthlyCapUsd: "" }, PACKS)).toContain(
			"the monthly limit above"
		);
	});

	test("use no banned words", () => {
		const texts = [...STATES.map(autoTopUpStatus), consentText(DRAFT, PACKS)];
		for (const text of texts) {
			expect(text).not.toMatch(BANNED);
		}
	});
});
