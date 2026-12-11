/**
 * Games off the passed list (`@alchemy/shared/games-passed`), such as the
 * template games before their boot test, get no shared Firewall and no
 * image in the golden snapshot: they never run on a real VM, and every
 * Firewall takes one of Hetzner's 50 (security GT5).
 */
import { describe, expect, test } from "bun:test";
import { OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";
import { GAME_LIST, GAMES, type GameDefinition } from "@alchemy/shared/games";

import { readCustomerBaseInputs } from "../src/customer-base";
import { sharedFirewallGames } from "../src/game-firewalls";
import { goldenImages } from "../src/golden-image";

/** A core game under an id that is not on the passed list, for the filters. */
const community = (id: string): GameDefinition =>
	({ ...GAMES.cs2, id, tier: "community" }) as GameDefinition;

describe("community games and the platform resources", () => {
	test("sharedFirewallGames leaves every game off the passed list out", () => {
		const games = [GAMES.tf2, community("nope"), GAMES.css, GAMES.cs2];
		expect(sharedFirewallGames(games).map((game) => game.id)).toEqual([
			"tf2",
			"cs2",
		]);
		expect(sharedFirewallGames()).toEqual([...OFFERED_GAME_LIST]);
	});

	test("CustomerBase declares Firewalls for the offered games only", () => {
		const inputs = readCustomerBaseInputs({});
		expect(inputs.games.map((game) => game.id)).toEqual(
			sharedFirewallGames().map((game) => game.id)
		);
		// The template games are registered but get no Firewall.
		expect(inputs.games).toHaveLength(OFFERED_GAME_LIST.length);
		expect(GAME_LIST.length).toBeGreaterThan(OFFERED_GAME_LIST.length);
	});

	test("the golden snapshot bakes the images of the offered games only", () => {
		expect(goldenImages()).toEqual(
			goldenImages(OFFERED_GAME_LIST.map((game) => game.image))
		);
	});
});
