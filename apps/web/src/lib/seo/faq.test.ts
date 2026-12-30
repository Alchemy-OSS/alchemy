/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { installCatalogPrices } from "@alchemy/shared/catalog-prices";
import { GAME_LIST, GAMES } from "@alchemy/shared/games";
import {
	formatCents,
	gameVolumeGb,
	planSupportsGame,
	SELLABLE_PLAN_LIST,
} from "@alchemy/shared/plans";

import { LEGAL_TEMPLATES } from "../legal-templates";
import { gameFaq, pricingFaq, refundPolicyText } from "./faq";

// \b: "for Freeciv" is a game name, not a price.
const FORBIDDEN = /trial|free tier|try (it )?free\b|for free\b/i;

describe("game page FAQ", () => {
	test("every game gets its own questions, none repeated, no trial wording", () => {
		const allQuestions: string[] = [];
		for (const game of GAME_LIST) {
			const faq = gameFaq(game);
			expect(faq.length).toBeGreaterThanOrEqual(5);
			for (const entry of faq) {
				expect(entry.question).toContain(game.shortName);
				expect(entry.answer.length).toBeGreaterThan(40);
				expect(`${entry.question} ${entry.answer}`).not.toMatch(FORBIDDEN);
				expect(entry.answer).not.toContain("{{");
			}
			allQuestions.push(...faq.map((entry) => entry.question));
		}
		expect(new Set(allQuestions).size).toBe(allQuestions.length);
	});

	test("start time comes from the game's first boot time", () => {
		const [first] = gameFaq(GAMES.cs2);
		expect(first?.answer).toContain(`${GAMES.cs2.firstBootMinutes} minutes`);
	});

	test("a game that cannot count players is not promised auto-sleep", () => {
		for (const game of GAME_LIST) {
			const sleep = gameFaq(game).find((entry) =>
				entry.question.includes("sleep when nobody plays")
			);
			if (game.query === "none") {
				expect(sleep?.answer).toContain("does not go to sleep by itself");
			} else {
				expect(sleep?.answer.startsWith("Yes, when auto-sleep is on")).toBe(
					true
				);
			}
		}
	});

	test("mods are only claimed for games with mod or Workshop support", () => {
		const hasMods = (id: keyof typeof GAMES) =>
			gameFaq(GAMES[id]).some((entry) => entry.question.includes("mods"));
		expect(hasMods("minecraft-java")).toBe(true);
		expect(hasMods("cs2")).toBe(true);
		expect(hasMods("tf2")).toBe(true);
		expect(hasMods("minecraft-bedrock")).toBe(false);
		const java = gameFaq(GAMES["minecraft-java"]).find((entry) =>
			entry.question.includes("mods")
		);
		// Server types come from the catalog's TYPE options.
		expect(java?.answer).toContain("Paper");
		expect(java?.answer).toContain("Fabric");
	});

	test("storage is named as a need where it rules out a plan", () => {
		const plan = (id: keyof typeof GAMES) =>
			gameFaq(GAMES[id]).find((entry) =>
				entry.question.startsWith("Which plan")
			)?.answer;
		expect(plan("cs2")).toContain(
			`of memory for the game and ${gameVolumeGb(GAMES.cs2)} GB of storage, so every plan`
		);
		expect(plan("minecraft-java")).not.toContain("of storage");
	});

	test("the plan answer names the recommended plan with its real price", () => {
		for (const game of GAME_LIST) {
			const recommended = SELLABLE_PLAN_LIST.find(
				(plan) => plan.id === game.recommendedPlan
			);
			const answer = gameFaq(game).find((entry) =>
				entry.question.startsWith("Which plan")
			)?.answer;
			if (recommended && planSupportsGame(recommended, game)) {
				expect(answer).toContain(recommended.name);
				expect(answer).toContain(formatCents(recommended.priceMonthlyCents));
			}
		}
	});

	test("with no plan on sale there is no plan question and no price", () => {
		const faq = gameFaq(GAMES.cs2, []);
		expect(faq.some((entry) => entry.question.startsWith("Which plan"))).toBe(
			false
		);
		expect(faq.some((entry) => entry.answer.includes("$"))).toBe(false);
	});

	test("a changing address is only mentioned where the Static IP add-on is sold", () => {
		const text = () =>
			gameFaq(GAMES.tf2)
				.map((entry) => entry.answer)
				.join(" ");
		expect(text()).not.toContain("address may change");
		installCatalogPrices({ features: { staticIpAddon: true } });
		try {
			expect(text()).toContain(
				"Without the Static IP add-on the address may change"
			);
		} finally {
			installCatalogPrices({ features: { staticIpAddon: false } });
		}
	});

	test("world import is only mentioned for games with world management", () => {
		const move = (id: keyof typeof GAMES) =>
			gameFaq(GAMES[id]).find((entry) =>
				entry.question.startsWith("Can I move")
			)?.answer;
		expect(move("minecraft-java")).toContain("Worlds tab");
		expect(move("cs2")).not.toContain("Worlds tab");
	});
});

/** Words that promise paying by the hour. */
const HOURLY =
	/by the hour|per hour|per started hour|running hour|usage billing|sleeping rate|\/h\b/i;

describe("billing mode", () => {
	test("monthly plans only: no game or pricing answer promises hourly billing", () => {
		const entries = [
			...pricingFaq(false),
			...GAME_LIST.flatMap((game) => gameFaq(game, SELLABLE_PLAN_LIST, false)),
		];
		for (const entry of entries) {
			expect(`${entry.question} ${entry.answer}`).not.toMatch(HOURLY);
		}
		expect(
			pricingFaq(false).some(
				(entry) => entry.question === "Can I get a refund?"
			)
		).toBe(true);
	});

	test("usage billing keeps the hourly answers", () => {
		expect(pricingFaq(true).some((entry) => HOURLY.test(entry.answer))).toBe(
			true
		);
		const [, sleep] = gameFaq(
			GAMES["minecraft-java"],
			SELLABLE_PLAN_LIST,
			true
		);
		expect(sleep?.answer).toContain("sleeping rate");
	});
});

describe("pricing FAQ", () => {
	test("covers hourly billing, sleep and refunds without trial wording", () => {
		const faq = pricingFaq(true);
		const text = faq.map((entry) => `${entry.question} ${entry.answer}`);
		expect(text.join(" ")).not.toMatch(FORBIDDEN);
		expect(
			faq.some((entry) => entry.question === "What does asleep mean?")
		).toBe(true);
		expect(
			faq.some((entry) => entry.answer.includes("Billed per started hour"))
		).toBe(true);
	});

	test("the refund answer quotes the refund policy, nothing more", () => {
		const refund = pricingFaq(true).find(
			(entry) => entry.question === "Can I get a refund?"
		);
		const policy = LEGAL_TEMPLATES.refunds.sections
			.flatMap((section) => section.paragraphs ?? [])
			.join(" ");
		const monthly = refundPolicyText("Monthly plans");
		const usage = refundPolicyText("Usage billing");
		expect(monthly).not.toBeNull();
		expect(usage).not.toBeNull();
		expect(policy).toContain(monthly ?? "");
		expect(refund?.answer).toContain(monthly ?? "");
		expect(refund?.answer).toContain(usage ?? "");
	});

	test("a missing policy section is left out instead of guessed", () => {
		expect(refundPolicyText("No such section")).toBeNull();
	});
});
