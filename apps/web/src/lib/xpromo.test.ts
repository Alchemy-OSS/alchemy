/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import type { XpromoPromoDto } from "@alchemy/shared/xpromo";

import {
	bannerVisible,
	parseDismissed,
	showsTf2Promo,
	withDismissed,
	xpromoClick,
} from "./xpromo";

const BANNER: XpromoPromoDto = {
	body: "Smissmas on Renown: winter contracts and a free pass track in Mann vs. Machine.",
	campaign: "smissmas-2026",
	cta: "Play Smissmas",
	headline: "Smissmas is on",
	loud: true,
	surface: "alchemy-dashboard-banner",
	url: "https://renown.tf/play?utm_source=alchemy&utm_medium=alchemy-dashboard-banner&utm_campaign=smissmas-2026",
};

describe("Renown cross-promo view", () => {
	test("the TF2 cards are for TF2 only", () => {
		expect(showsTf2Promo("tf2")).toBe(true);
		for (const gameId of ["cs2", "minecraft-java", null, undefined]) {
			expect(showsTf2Promo(gameId)).toBe(false);
		}
	});

	test("clicks report surface and campaign, skipping campaigns the API refuses", () => {
		expect(xpromoClick(BANNER)).toEqual({
			campaign: "smissmas-2026",
			surface: "alchemy-dashboard-banner",
		});
		expect(xpromoClick({ ...BANNER, campaign: "season-4-start" })).toEqual({
			campaign: "season-4-start",
			surface: "alchemy-dashboard-banner",
		});
		expect(xpromoClick({ ...BANNER, campaign: "brand-new-event" })).toBeNull();
	});

	test("the banner shows during a tentpole until its campaign is dismissed", () => {
		expect(bannerVisible(BANNER, [])).toBe(true);
		expect(bannerVisible(BANNER, ["smissmas-2026"])).toBe(false);
		expect(bannerVisible(BANNER, ["scream-fortress-2027"])).toBe(true);
		expect(bannerVisible({ ...BANNER, loud: false }, [])).toBe(false);
		expect(bannerVisible(null, [])).toBe(false);
		expect(bannerVisible(undefined, [])).toBe(false);
	});

	test("dismissed campaigns survive bad storage and stay bounded", () => {
		expect(parseDismissed(null)).toEqual([]);
		expect(parseDismissed("{not json")).toEqual([]);
		expect(parseDismissed('{"a":1}')).toEqual([]);
		expect(parseDismissed('["a",2,"b"]')).toEqual(["a", "b"]);
		expect(withDismissed(["a", "b"], "a")).toEqual(["b", "a"]);
		let list: string[] = [];
		for (let index = 0; index < 30; index += 1) {
			list = withDismissed(list, `c${index}`);
		}
		expect(list).toHaveLength(20);
		expect(list.at(-1)).toBe("c29");
		expect(parseDismissed(JSON.stringify(list))).toEqual(list);
	});
});
