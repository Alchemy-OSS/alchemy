/**
 * More games: the shared Firewall of each new game opens exactly the ports
 * its definition marks public, and the Firewall count stays far below
 * Hetzner's account-wide limit.
 */
import { describe, expect, test } from "bun:test";
import { OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";
import {
	GAME_LIST,
	GAMES,
	type GameId,
	isLegacyGameId,
} from "@alchemy/shared/games";
import { SFTP_PORT } from "@alchemy/shared/sftp";
import { wakerListenPorts } from "@alchemy/shared/waker";

import { customerBasePlan } from "../src/customer-base";
import {
	extrasFirewallRules,
	gameFirewallRules,
} from "../src/game-firewall-rules";
import {
	formatGameFirewallIdsEnv,
	gameFirewallLabels,
	gameFirewallResourceId,
	parseGameFirewallIdsEnv,
} from "../src/game-firewalls";

/** Hetzner's account-wide Firewall limit (all projects count). */
const HETZNER_FIREWALL_LIMIT = 50;
/** A Hetzner label value: at most 63 of these characters, alphanumeric at both ends. */
const LABEL_VALUE = /^[a-z0-9A-Z]([a-z0-9A-Z._-]{0,61}[a-z0-9A-Z])?$/;
const SSH = ["10.0.0.1/32"];

const gameRuleKeys = (gameId: GameId): string[] =>
	gameFirewallRules(GAMES[gameId], SSH)
		.filter((rule) => rule.protocol !== "icmp" && rule.port !== "22")
		.map((rule) => `${rule.protocol}/${rule.port}`)
		.sort();

describe("shared game Firewalls of the new games", () => {
	test("each opens exactly its public ports", () => {
		expect(gameRuleKeys("gmod")).toEqual(["udp/27015"]);
		expect(gameRuleKeys("l4d2")).toEqual(["udp/27015"]);
		expect(gameRuleKeys("rust")).toEqual(["udp/28015", "udp/28017"]);
		expect(gameRuleKeys("valheim")).toEqual([
			"udp/2456",
			"udp/2457",
			"udp/2458",
		]);
		expect(gameRuleKeys("palworld")).toEqual(["udp/27015", "udp/8211"]);
		expect(gameRuleKeys("terraria")).toEqual(["tcp/7777"]);
		expect(gameRuleKeys("satisfactory")).toEqual([
			"tcp/7777",
			"tcp/8888",
			"udp/7777",
		]);
		expect(gameRuleKeys("project-zomboid")).toEqual(["udp/16261", "udp/16262"]);
	});

	test("no admin port (RCON, REST) of any game is ever opened", () => {
		for (const game of GAME_LIST) {
			const opened = new Set(gameRuleKeys(game.id));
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
		// The loopback-only ports of the new games, by name.
		expect(gameRuleKeys("gmod")).not.toContain("tcp/27015");
		expect(gameRuleKeys("rust")).not.toContain("tcp/28016");
		expect(gameRuleKeys("palworld")).not.toContain("tcp/8212");
		expect(gameRuleKeys("palworld")).not.toContain("tcp/25575");
		expect(gameRuleKeys("project-zomboid")).not.toContain("tcp/27015");
	});

	test("every rule set also has SSH from the given sources and ICMP only", () => {
		for (const game of GAME_LIST.filter((g) => !isLegacyGameId(g.id))) {
			const rules = gameFirewallRules(game, SSH);
			const ssh = rules.filter((rule) => rule.port === "22");
			expect(ssh).toHaveLength(1);
			expect(ssh[0]?.sourceIps).toEqual(SSH);
			expect(rules.filter((rule) => rule.protocol === "icmp")).toHaveLength(1);
			for (const rule of rules) {
				expect(rule.direction).toBe("in");
				expect((rule.description ?? "").length).toBeLessThanOrEqual(255);
			}
		}
	});

	test("CustomerBase declares one Firewall per port set, with valid labels and ids", () => {
		const plan = customerBasePlan(OFFERED_GAME_LIST, SSH);
		// 80 games, 41 port sets: the GoldSrc and Source games on 27015/udp
		// share one Firewall, and so do the other games with equal ports.
		expect(plan.flatMap((entry) => entry.games)).toHaveLength(
			OFFERED_GAME_LIST.length
		);
		expect(OFFERED_GAME_LIST).toHaveLength(80);
		expect(plan).toHaveLength(41);
		expect(new Set(plan.map((entry) => entry.id)).size).toBe(41);
		const shared = plan.find((entry) => entry.games.includes("cs16"));
		expect(shared?.gameId).toBe("gmod");
		expect(shared?.games).toContain("svencoop");
		for (const entry of plan) {
			expect(entry.id).toBe(gameFirewallResourceId(entry.gameId));
			for (const value of Object.values(gameFirewallLabels(entry.gameId))) {
				expect(value).toMatch(LABEL_VALUE);
			}
			const keys = entry.rules.map((rule) => `${rule.protocol}/${rule.port}`);
			expect(keys).toContain(`tcp/${SFTP_PORT}`);
			// Hetzner allows 50 rules per Firewall.
			expect(entry.rules.length).toBeLessThanOrEqual(50);
		}
	});

	test("the Firewall count stays below Hetzner's limit of 50", () => {
		// One per port set, one for the control plane, one per waker
		// location, plus one per server that has extra ports.
		const portSets = customerBasePlan(OFFERED_GAME_LIST, SSH).length;
		const fixed = portSets + 1;
		expect(fixed).toBe(42);
		// With a waker in each of six locations there is room left for only 2
		// servers with extra ports: the next game with a new port set needs
		// Firewalls grouped another way or a higher limit from Hetzner. One
		// Firewall per game would not fit at all.
		expect(HETZNER_FIREWALL_LIMIT - fixed - 6).toBe(2);
	});

	test("extra ports that the game already opens need no own Firewall rule", () => {
		expect(
			extrasFirewallRules(GAMES.rust, {
				extraPorts: [{ port: 28_017, protocol: "udp" }],
				sftpEnabled: true,
			})
		).toEqual([]);
		expect(
			extrasFirewallRules(GAMES.cs2, {
				extraPorts: [{ port: 27_015, protocol: "udp" }],
				sftpEnabled: false,
			})
		).toEqual([]);
		const extras = extrasFirewallRules(GAMES.rust, {
			extraPorts: [{ port: 28_082, protocol: "tcp" }],
			sftpEnabled: false,
		});
		expect(extras.map((rule) => `${rule.protocol}/${rule.port}`)).toEqual([
			"tcp/28082",
		]);
	});

	test("the operator override accepts the new game ids", () => {
		const ids = parseGameFirewallIdsEnv(
			"gmod=11, project-zomboid=12,valheim=13"
		);
		expect(ids).toEqual({ gmod: "11", "project-zomboid": "12", valheim: "13" });
		expect(formatGameFirewallIdsEnv(ids)).toBe(
			"gmod=11,project-zomboid=12,valheim=13"
		);
		expect(() => parseGameFirewallIdsEnv("not-a-game=1")).toThrow(
			"unknown game"
		);
	});

	test("the waker Firewall opens no port for the new games", () => {
		expect(
			wakerListenPorts()
				.map((port) => `${port.protocol}/${port.port}`)
				.sort()
		).toEqual(
			["tcp/25565", "tcp/27015", "udp/19132", "udp/27015", "udp/27020"].sort()
		);
	});
});
