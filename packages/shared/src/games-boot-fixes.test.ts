import { describe, expect, test } from "bun:test";

import { GAMES } from "./games";

/**
 * Template fixes from the 3 Dec boot test on a real host. The log lines are
 * copied from that run (docker logs of the agent's container flags, no TTY).
 */

const started = (id: keyof typeof GAMES) =>
	new RegExp(GAMES[id].startedPattern);

describe("boot test fixes", () => {
	test("Left 4 Dead 2: started once the first map is up, from stderr", () => {
		const pattern = started("l4d2");
		// Printed before the map loads (the launcher and SteamCMD app id).
		for (const line of [
			"Setting breakpad minidump AppID = 222860",
			"[0mSuccess! App '222860' fully installed.",
			'#Game_srv.so loaded for "Left 4 Dead 2"',
			"Server is hibernating",
		]) {
			expect(pattern.test(line)).toBe(false);
		}
		// stderr, so it reaches the log at once; stdout is block-buffered.
		expect(pattern.test("Setting breakpad minidump AppID = 550")).toBe(true);
		expect(pattern.test("Setting breakpad minidump AppID = 5500")).toBe(false);
		// The Steam lines still count when they do arrive.
		expect(pattern.test("   VAC secure mode is activated.")).toBe(true);
	});

	test("Left 4 Dead 2: runs on a terminal, or its console answers late", () => {
		// 17 Dec, real host: without one each answer came out only after the
		// next command. The image's entrypoint is ./entrypoint.sh, a bash script
		// that passes a command on to the game, so the terminal comes from the
		// file bash reads first.
		expect(GAMES.l4d2.command).toBeUndefined();
		expect(GAMES.l4d2.env.BASH_ENV).toBe(
			"$(echo '[ -t 1 ] || exec script -qefc ./entrypoint.sh -E never /dev/null' > /tmp/tty; echo /tmp/tty)"
		);
		expect(GAMES.l4d2.env.EXTRA_ARGS).toBe("-norestart");
	});

	test("Garry's Mod: runs on a terminal, or its console is dead", () => {
		// 16 Dec, real host: without one the server printed nothing, answered no
		// command and was killed after `quit`. The server name "Alchemy GMod"
		// came out as "Alchemy" until it was passed in quotes.
		expect(GAMES.gmod.command).toEqual([
			"script",
			"-qefc",
			'[ -n "$NAME" ] && export NAME="\\"$NAME\\""; exec /home/gmod/install.sh',
			"-E",
			"never",
			"/dev/null",
		]);
		expect(started("gmod").test("VAC secure mode is activated.")).toBe(true);
	});

	test("Team Fortress 2: runs on a terminal and stays stopped", () => {
		// 16 Dec, real host: without one it answered nothing and ignored `quit`;
		// with the image's own flags it was back ten seconds after `quit`.
		expect(GAMES.tf2.command).toEqual([
			"script",
			"-qefc",
			"sed -i s/-autoupdate/-norestart/ entry.sh; exec bash entry.sh",
			"-E",
			"never",
			"/dev/null",
		]);
		expect(started("tf2").test("VAC secure mode is activated.")).toBe(true);
	});

	test("Project Zomboid: sqlite-jdbc unpacks its library outside /tmp", () => {
		const options = GAMES["project-zomboid"].env.JAVA_TOOL_OPTIONS;
		expect(options).toBe("-Dorg.sqlite.tmpdir=/home/steam/pz-dedicated");
		// Not below the data mount: the volume is the save, not program files.
		expect(options?.includes(GAMES["project-zomboid"].dataMountPath)).toBe(
			false
		);
	});

	test("Satisfactory: /tmp/dumps comes from the volume, the data stays put", () => {
		const definition = GAMES.satisfactory;
		expect(definition.extraMounts).toEqual([
			{ source: "logs/dumps", target: "/tmp/dumps" },
		]);
		expect(definition.dataMountPath).toBe("/config");
	});
});
