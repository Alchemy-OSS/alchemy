/**
 * Shared game Firewalls are one per port set: games with the same public
 * ports share one, owned by the first of them to go live, so a new game never
 * moves a server to another Firewall.
 */
import { describe, expect, test } from "bun:test";
import { GAME_LIST, GAMES, type GameId } from "@alchemy/shared/games";

import { customerBasePlan } from "../src/customer-base";
import {
	firewallOwner,
	firewallPortSet,
	gameFirewallTargets,
} from "../src/game-firewalls";

describe("Firewalls shared per port set", () => {
	test("every game is in one Firewall, owner first, members share its ports", () => {
		const plan = customerBasePlan(GAME_LIST, ["10.0.0.1/32"]);
		const portSets = plan.map((entry) => firewallPortSet(GAMES[entry.gameId]));
		expect(new Set(portSets).size).toBe(plan.length);
		for (const entry of plan) {
			expect(entry.games[0]).toBe(entry.gameId);
			for (const gameId of entry.games) {
				expect(firewallPortSet(GAMES[gameId])).toBe(
					firewallPortSet(GAMES[entry.gameId])
				);
				expect(firewallOwner(gameId, GAME_LIST)).toBe(entry.gameId);
			}
		}
	});

	test("games with the same ports share one Firewall, owned by the first to go live", () => {
		expect(firewallPortSet(GAMES.cs2)).toBe(firewallPortSet(GAMES.tf2));
		expect(firewallOwner("cs2")).toBe("tf2");
		expect(firewallOwner("tf2")).toBe("tf2");
		expect(firewallOwner("minecraft-java")).toBe("minecraft-java");
		// A cs2 server belongs on tf2's Firewall; an old cs2 Firewall keeps
		// only what is attached to it already.
		const firewalls = new Map<
			GameId,
			{ applied_to?: { server: { id: number }; type: string }[]; id: number }[]
		>([
			[
				"cs2",
				[{ applied_to: [{ server: { id: 7 }, type: "server" }], id: 30 }],
			],
			["tf2", [{ applied_to: [], id: 12 }]],
		]);
		expect(
			gameFirewallTargets(firewalls, [
				{ id: 7, labels: { "alchemy-game-cloud/game": "cs2" } },
				{ id: 9, labels: { "alchemy-game-cloud/game": "tf2" } },
			])
		).toEqual({ cs2: [7], tf2: [7, 9] });
	});
});
