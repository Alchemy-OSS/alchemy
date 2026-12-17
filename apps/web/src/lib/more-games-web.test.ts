/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { OFFERED_GAME_LIST as GAME_LIST } from "@alchemy/shared/game-tier";
import {
	GAMES,
	type GameId,
	isLegacyGameId,
	LAUNCH_ARG_VALUE_MESSAGE,
} from "@alchemy/shared/games";
import { gameHasPlayerList, PLAYER_ACTIONS } from "@alchemy/shared/players";

import { validateVariables } from "../app/deploy/deploy-state";
import {
	GAME_SENTENCE_MAX_NAMES,
	gameNamesSentence,
	shortGameNamesLine,
	shortGameNamesSentence,
} from "./copy";
import { gamesInPickerOrder, PICKER_GAMES } from "./game-catalog";
import { gsltAppId, hasGsltHelper, publicPlayWarnings } from "./gslt";
import { gameHasTab } from "./panel/access";
import { connectHint, connectView } from "./panel/connect";
import {
	connectInstructions,
	consoleFilters,
	consoleLineMatches,
	consolePatterns,
	isSourceGame,
	quickCommands,
	suggestedPrompts,
} from "./panel/game-helpers";
import { supportsMods, workshopDescription, workshopLink } from "./panel/mods";
import {
	actionInput,
	nameFormActions,
	noPlayerListText,
	playersOnlineText,
	playersReadOnly,
	rowActions,
	showsA2sColumns,
	unnamedPlayersText,
} from "./panel/players";
import { isImportableWorldFile, worldFileAccept } from "./panel/worlds";
import {
	autoWakeBlockedReason,
	STATIC_IP_DESCRIPTION,
	STATIC_IP_TITLE,
	staticIpDescriptionFor,
	staticIpTitleFor,
	WITHOUT_STATIC_IP_NOTE,
	wakeGamesNote,
	withoutStaticIpNoteFor,
} from "./static-ip";

const NEW_GAMES = GAME_LIST.filter((game) => !isLegacyGameId(game.id));
const GENERIC_GAMES = GAME_LIST.filter((game) => game.family === "generic");
const TRAILING_DOT = /\.$/;

describe("more games: connect card per family", () => {
	test("Source games (old and new) get the connect command and steam link", () => {
		for (const gameId of ["tf2", "cs2", "gmod", "l4d2"] as const) {
			expect(isSourceGame(gameId)).toBe(true);
			expect(connectView({ connectAddress: "1.2.3.4:27015", gameId })).toEqual({
				address: "1.2.3.4:27015",
				command: "connect 1.2.3.4:27015",
				joinUrl: "steam://connect/1.2.3.4:27015",
				kind: "command",
			});
			expect(connectHint(gameId)).toContain(GAMES[gameId].shortName);
		}
	});

	test("generic games show the plain address and their join hint", () => {
		expect(GENERIC_GAMES.length).toBeGreaterThan(0);
		for (const game of GENERIC_GAMES) {
			expect(isSourceGame(game.id)).toBe(false);
			const view = connectView({
				connectAddress: "1.2.3.4:2456",
				gameId: game.id,
			});
			expect(view).toEqual({
				address: "1.2.3.4:2456",
				full: "1.2.3.4:2456",
				kind: "address",
			});
			expect(connectHint(game.id)).toBe(game.joinHint ?? "");
			const instructions = connectInstructions({
				connectAddress: "1.2.3.4:2456",
				gameId: game.id,
			} as Parameters<typeof connectInstructions>[0]);
			expect(instructions.joinUrl).toBeNull();
			expect(instructions.copyValue).toBe("1.2.3.4:2456");
			expect(instructions.steps[0]).toBe(game.joinHint ?? "");
			expect(instructions.steps.join(" ")).not.toContain("steam://");
		}
	});

	test("Minecraft keeps its own views", () => {
		expect(
			connectView({ connectAddress: "1.2.3.4:25565", gameId: "minecraft-java" })
				.kind
		).toBe("address");
		expect(
			connectView({
				connectAddress: "1.2.3.4:19132",
				gameId: "minecraft-bedrock",
			}).kind
		).toBe("fields");
	});
});

describe("more games: console", () => {
	test("quick commands come from the definition, empty without console input", () => {
		for (const game of GAME_LIST) {
			expect(quickCommands(game.id)).toEqual(
				game.consoleInput ? game.quickCommands : []
			);
		}
		expect(quickCommands("valheim")).toEqual([]);
		expect(quickCommands("terraria").length).toBeGreaterThan(0);
		expect(
			quickCommands("gmod").some((c) => c.command.startsWith("changelevel"))
		).toBe(true);
	});

	test("generic games use neutral problem patterns and no chat filter", () => {
		for (const game of GENERIC_GAMES) {
			const patterns = consolePatterns(game.id);
			expect(patterns.chat).toBeNull();
			expect(patterns.commands).toBeNull();
			expect(consoleFilters(game.id)).not.toContain("chat");
			expect(consoleFilters(game.id).includes("commands")).toBe(
				game.consoleInput
			);
			for (const line of [
				"ERROR: could not bind",
				"Unhandled Exception: boom",
				"FATAL error",
				"[Warn] low memory",
				"warning: slow tick",
			]) {
				expect(consoleLineMatches(game.id, "problems", line)).toBe(true);
			}
			expect(consoleLineMatches(game.id, "problems", "Server started")).toBe(
				false
			);
			expect(consoleLineMatches(game.id, "chat", "<Bob> hi")).toBe(false);
		}
	});

	test("Source games keep the TF2 patterns and every filter", () => {
		expect(consolePatterns("gmod")).toEqual(consolePatterns("tf2"));
		expect(consoleFilters("l4d2")).toEqual([
			"all",
			"problems",
			"chat",
			"commands",
		]);
	});

	test("assistant prompts are neutral for new games", () => {
		expect(suggestedPrompts("rust").join(" ")).not.toContain("2fort");
		expect(suggestedPrompts("rust").at(-1)).toContain(
			GAMES.rust.configFiles[0]?.label ?? "-"
		);
		const valheim = suggestedPrompts("valheim");
		expect(valheim[0]).toContain("crash");
		expect(valheim[1]).toContain("CPU and memory");
		const l4d2 = suggestedPrompts("l4d2");
		expect(l4d2).toHaveLength(2);
		const gmod = suggestedPrompts("gmod");
		expect(gmod.at(-1)).toContain(GAMES.gmod.configFiles[0]?.label ?? "-");
		expect(suggestedPrompts("tf2").join(" ")).toContain("2fort");
	});
});

describe("more games: players, tabs and worlds", () => {
	test("generic games list players only where they answer A2S, and have no actions", () => {
		const listed = GENERIC_GAMES.filter((game) => gameHasPlayerList(game.id))
			.map((game) => game.id)
			.sort();
		expect(listed).toEqual([
			"7dtd",
			"action-source",
			"ark",
			"arma-reforger",
			"avorion",
			"barotrauma",
			"base-defense",
			"bb2",
			"black-mesa",
			"chivalry",
			"core-keeper",
			"day-of-dragons",
			"doi",
			"fof",
			"harsh-doorstop",
			"insurgency",
			"iosoccer",
			"jabroni-brawl",
			"kf2",
			"mcv",
			"ns2",
			"ns2-combat",
			"nuclear-option",
			"pf2",
			"project-cars",
			"project-zomboid",
			"quake-live",
			"rising-world",
			"rust",
			"stickybots",
			"survive-the-nights",
			"svencoop",
			"tf2c",
			"unturned",
			"valheim",
			"vein",
		]);
		for (const game of GENERIC_GAMES) {
			expect(gameHasPlayerList(game.id)).toBe(game.query === "a2s");
			// No list, no Players tab, so nothing promises one.
			expect(gameHasTab(game, "players")).toBe(game.query === "a2s");
			// A read-only list: score and time from A2S, no ping, no action.
			expect(playersReadOnly(game.id)).toBe(true);
			expect(showsA2sColumns(game.id)).toBe(true);
			expect(rowActions(game.id)).toEqual([]);
			expect(nameFormActions(game.id)).toEqual([]);
		}
		for (const gameId of ["palworld", "satisfactory", "terraria"] as const) {
			expect(gameHasTab(GAMES[gameId], "players")).toBe(false);
		}
		expect(playersReadOnly("tf2")).toBe(false);
		expect(playersReadOnly("minecraft-java")).toBe(false);
		expect(showsA2sColumns("tf2")).toBe(true);
		expect(showsA2sColumns("minecraft-bedrock")).toBe(false);
	});

	test("a count without names is said as a count, never as rows", () => {
		expect(unnamedPlayersText(0, 0)).toBeNull();
		expect(unnamedPlayersText(3, 3)).toBeNull();
		// Bots can make the list longer than the count.
		expect(unnamedPlayersText(2, 4)).toBeNull();
		expect(unnamedPlayersText(3, 0)).toBe(
			"The game reports how many players are online, but not their names."
		);
		expect(unnamedPlayersText(3, 2)).toBe(
			"1 more player is online, but the game does not report the name."
		);
		expect(unnamedPlayersText(5, 2)).toBe(
			"3 more players are online, but the game does not report their names."
		);
		expect(playersOnlineText(1)).toBe("1 player online");
		// A list over A2S alone says why it is empty while the game runs.
		expect(noPlayerListText("rust")).toContain("answers the Steam query");
		expect(noPlayerListText("valheim")).toContain("List publicly");
		expect(noPlayerListText("tf2")).toBe(
			"The player list is available while the game is running."
		);
		expect(playersOnlineText(4)).toBe("4 players online");
	});

	test("new Source games act like TF2", () => {
		for (const gameId of ["gmod", "l4d2"] as const) {
			expect(gameHasPlayerList(gameId)).toBe(true);
			expect(gameHasTab(GAMES[gameId], "players")).toBe(true);
			expect(rowActions(gameId)).toEqual(rowActions("tf2"));
			expect(PLAYER_ACTIONS[gameId]).toEqual(PLAYER_ACTIONS.tf2);
			const player = { name: "Bob", steamId: null, userId: 3 };
			expect(actionInput(gameId, "kick", player)).toEqual(
				actionInput("tf2", "kick", player)
			);
		}
	});

	test("Mods and Worlds tabs only where the game supports them", () => {
		expect(gameHasTab(GAMES["minecraft-java"], "mods")).toBe(true);
		expect(gameHasTab(GAMES.cs2, "mods")).toBe(true);
		expect(gameHasTab(GAMES.gmod, "mods")).toBe(true);
		expect(gameHasTab(GAMES["project-zomboid"], "mods")).toBe(true);
		// Left 4 Dead 2 has no Workshop variables, but it runs SourceMod.
		expect(gameHasTab(GAMES.l4d2, "mods")).toBe(true);
		expect(gameHasTab(GAMES.tf2, "mods")).toBe(true);
		for (const gameId of [
			"rust",
			"valheim",
			"palworld",
			"terraria",
			"satisfactory",
		] as const) {
			expect(supportsMods(GAMES[gameId])).toBe(false);
			expect(gameHasTab(GAMES[gameId], "mods")).toBe(false);
			expect(gameHasTab(GAMES[gameId], "worlds")).toBe(false);
		}
		expect(gameHasTab(GAMES.rust, "console")).toBe(true);
		expect(gameHasTab(GAMES.rust, "players")).toBe(true);
		expect(gameHasTab(GAMES.terraria, "players")).toBe(false);
		expect(gameHasTab(GAMES["minecraft-java"], "players")).toBe(true);
	});

	test("Workshop links come from the Steam app id", () => {
		expect(workshopLink(GAMES.tf2)).toBe(
			"https://steamcommunity.com/app/440/workshop/"
		);
		expect(workshopLink(GAMES.cs2)).toBe(
			"https://steamcommunity.com/app/730/workshop/"
		);
		expect(workshopLink(GAMES.gmod)).toBe(
			"https://steamcommunity.com/app/4000/workshop/"
		);
		expect(workshopLink(GAMES.rust)).toBeNull();
		expect(workshopLink(GAMES["minecraft-java"])).toBeNull();
		expect(workshopDescription(GAMES.tf2)).toContain("Steam Web API key");
		expect(
			workshopDescription(GAMES["project-zomboid"]).length
		).toBeGreaterThan(0);
	});

	test(".mcworld stays Bedrock only", () => {
		expect(isImportableWorldFile("w.mcworld", "minecraft-bedrock")).toBe(true);
		expect(isImportableWorldFile("w.mcworld", "valheim")).toBe(false);
		expect(worldFileAccept("terraria")).not.toContain(".mcworld");
	});
});

describe("more games: Steam GSLT helper", () => {
	test("app id from the definition, helper only with a gslt variable", () => {
		expect(gsltAppId(GAMES.cs2)).toBe("730");
		expect(gsltAppId(GAMES.tf2)).toBe("440");
		expect(gsltAppId(GAMES.gmod)).toBe("4000");
		expect(hasGsltHelper(GAMES.gmod)).toBe(true);
		for (const gameId of [
			"l4d2",
			"rust",
			"valheim",
			"minecraft-java",
		] as const) {
			expect(hasGsltHelper(GAMES[gameId])).toBe(false);
			expect(publicPlayWarnings(GAMES[gameId], {})).toEqual([]);
		}
	});

	test("Garry's Mod gets the soft note with its own app id, never LAN-only", () => {
		const [warning] = publicPlayWarnings(GAMES.gmod, {});
		expect(warning?.severity).toBe("advisory");
		expect(warning?.message).toContain("app 4000");
		expect(warning?.message).not.toContain("LAN-only");
		expect(publicPlayWarnings(GAMES.gmod, { GSLT: "token" })).toEqual([]);
		expect(publicPlayWarnings(GAMES.cs2, {})[0]?.message).toContain("app 730");
	});
});

describe("more games: copy", () => {
	test("game lists are capped", () => {
		expect(GAME_SENTENCE_MAX_NAMES).toBe(4);
		const names = ["A", "B", "C", "D", "E", "F"].map((name) => ({ name }));
		expect(gameNamesSentence(names)).toBe("A, B, C, D and 2 more");
		expect(gameNamesSentence(names.slice(0, 4))).toBe("A, B, C and D");
		expect(gameNamesSentence(names, 6)).toBe("A, B, C, D, E and F");
		const sentence = shortGameNamesSentence();
		expect(sentence).toBe(
			`CS2, Bedrock, Minecraft, TF2 and ${GAME_LIST.length - 4} more`
		);
		expect(shortGameNamesLine(" · ")).toBe(
			`CS2 · Bedrock · Minecraft · TF2 · ${GAME_LIST.length - 4} more`
		);
		expect(gameNamesSentence().split(",").length).toBeLessThanOrEqual(5);
	});

	test("picker order: the four existing games, then the new ones by name", () => {
		const ids = PICKER_GAMES.map((game) => game.id);
		expect(ids.slice(0, 4)).toEqual([
			"cs2",
			"minecraft-bedrock",
			"minecraft-java",
			"tf2",
		]);
		const newer = PICKER_GAMES.slice(4).map((game) => game.name);
		expect(newer).toEqual([...newer].sort((a, b) => a.localeCompare(b, "en")));
		expect(PICKER_GAMES).toHaveLength(GAME_LIST.length);
		const shuffled = [...GAME_LIST].reverse();
		expect(
			gamesInPickerOrder(shuffled)
				.slice(0, 4)
				.every((g) => isLegacyGameId(g.id))
		).toBe(true);
	});

	test("no game carries a beta label, the 76 new ones included", () => {
		// Eight games, the sixty-five passed community templates and the three
		// games with a start script.
		expect(NEW_GAMES).toHaveLength(76);
		for (const game of GAME_LIST) {
			expect("beta" in game).toBe(false);
		}
	});
});

describe("more games: wake-on-connect copy", () => {
	test("the wake promise only for games that wake", () => {
		expect(staticIpDescriptionFor(GAMES.tf2)).toBe(STATIC_IP_DESCRIPTION);
		expect(staticIpDescriptionFor(GAMES.gmod)).toBe(STATIC_IP_DESCRIPTION);
		expect(staticIpDescriptionFor(undefined)).toBe(STATIC_IP_DESCRIPTION);
		expect(staticIpTitleFor(GAMES.cs2)).toBe(STATIC_IP_TITLE);
		expect(withoutStaticIpNoteFor(GAMES.cs2)).toBe(WITHOUT_STATIC_IP_NOTE);
		for (const game of GENERIC_GAMES) {
			const text = staticIpDescriptionFor(game);
			expect(text).toBe(
				`Keeps the same IP address while the server sleeps. ${game.shortName} servers don't wake when a player joins.`
			);
			expect(text.toLowerCase()).not.toContain("hibernat");
			expect(staticIpTitleFor(game)).toBe("Static IP");
			expect(withoutStaticIpNoteFor(game)).not.toContain("wake on connect");
			expect(
				autoWakeBlockedReason({ gameId: game.id, staticIp: undefined })
			).toBe(`${game.shortName} servers don't wake when a player joins.`);
		}
	});

	test("game-agnostic note names only the games that wake", () => {
		// Whole names only: "NS2: Combat" must not count as "NS2", nor "Age of
		// Chivalry" as "Chivalry".
		const and = " and ";
		const list = wakeGamesNote()
			.replace("Waking by joining is available for ", "")
			.replace(TRAILING_DOT, "");
		const last = list.lastIndexOf(and);
		const named = new Set([
			...list.slice(0, last).split(", "),
			list.slice(last + and.length),
		]);
		for (const game of GAME_LIST) {
			expect(named.has(game.shortName)).toBe(game.wakeOnConnect);
		}
	});

	test("auto-wake is not blocked by the game for wake games", () => {
		expect(
			autoWakeBlockedReason({ gameId: "tf2" as GameId, staticIp: false })
		).toContain("Static IP");
	});
});

describe("more games: wizard validation uses the shared rules", () => {
	test("Valheim password minimum length shows before the API refuses", () => {
		expect(validateVariables(GAMES.valheim, { SERVER_PASS: "abc" })).toEqual({
			SERVER_PASS: "Must be at least 5 characters",
		});
		expect(validateVariables(GAMES.valheim, { SERVER_PASS: "" })).toEqual({});
		expect(validateVariables(GAMES.valheim, { SERVER_PASS: "abcde" })).toEqual(
			{}
		);
	});

	test("composed launch arguments refuse spaces and quotes", () => {
		expect(
			validateVariables(GAMES.gmod, { SERVER_PASSWORD: "two words" })
		).toEqual({ SERVER_PASSWORD: LAUNCH_ARG_VALUE_MESSAGE });
		expect(
			validateVariables(GAMES.gmod, { SERVER_PASSWORD: "secret_1" })
		).toEqual({});
	});

	test("number range from the definition", () => {
		expect(validateVariables(GAMES.palworld, { PLAYERS: "64" }).PLAYERS).toBe(
			"Must be at most 32"
		);
	});
});
