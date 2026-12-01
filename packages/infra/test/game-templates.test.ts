/**
 * Game templates and the shared game Firewalls: template games are known
 * game ids, but they get no shared Firewall while they only run in the
 * simulated stack.
 */
import { describe, expect, test } from "bun:test";
import {
	GAME_LIST,
	isCommunityGame,
	templateGames,
} from "@alchemy/shared/games";

import { customerBasePlan } from "../src/customer-base";
import {
	formatGameFirewallIdsEnv,
	gameFirewallLabels,
	gameFirewallResourceId,
	parseGameFirewallIdsEnv,
	sharedFirewallGames,
} from "../src/game-firewalls";
import { gameFirewallRules } from "../src/game-server";

/** A Hetzner label value: at most 63 of these characters, alphanumeric at both ends. */
const LABEL_VALUE = /^[a-z0-9A-Z]([a-z0-9A-Z._-]{0,61}[a-z0-9A-Z])?$/;
const SSH = ["10.0.0.1/32"];
const TEMPLATE_GAMES = templateGames();

describe("game templates and the shared Firewalls", () => {
	test("sharedFirewallGames leaves every community template game out", () => {
		const shared = sharedFirewallGames();
		expect(shared).toHaveLength(12);
		expect(shared.some((game) => isCommunityGame(game))).toBe(false);
		expect(shared.length + TEMPLATE_GAMES.length).toBe(GAME_LIST.length);
		expect(customerBasePlan(shared, SSH)).toHaveLength(12);
	});

	test("a template game id is a valid game id for labels and the override", () => {
		for (const game of TEMPLATE_GAMES) {
			expect(gameFirewallResourceId(game.id)).toBe(`GameFirewall-${game.id}`);
			for (const value of Object.values(gameFirewallLabels(game.id))) {
				expect(value).toMatch(LABEL_VALUE);
			}
			const ids = parseGameFirewallIdsEnv(`${game.id}=123`);
			expect(formatGameFirewallIdsEnv(ids)).toBe(`${game.id}=123`);
		}
		expect(() => parseGameFirewallIdsEnv("not-a-game=1")).toThrow(
			"unknown game"
		);
	});

	test("the rules of a template game open its public ports and no admin port", () => {
		for (const game of TEMPLATE_GAMES) {
			const opened = new Set(
				gameFirewallRules(game, SSH)
					.filter((rule) => rule.protocol !== "icmp" && rule.port !== "22")
					.map((rule) => `${rule.protocol}/${rule.port}`)
			);
			for (const port of game.ports) {
				const key = `${port.protocol}/${port.port}`;
				const alsoPublic = game.ports.some(
					(other) =>
						other.public &&
						other.port === port.port &&
						other.protocol === port.protocol
				);
				expect(opened.has(key)).toBe(port.public || alsoPublic);
			}
		}
	});
});
