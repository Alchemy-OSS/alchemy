/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { GAMES } from "@alchemy/shared/games";
import { MAX_EXTRA_PORTS } from "@alchemy/shared/ports";
import {
	addCustomPort,
	badgeEmbedCode,
	hasPreset,
	localSubdomainError,
	normalizeSubdomainInput,
	portInputs,
	portsChanged,
	presetsFor,
	publicStatusPath,
	subdomainCheck,
	togglePreset,
} from "./network";

describe("network settings (F5/F12/F13)", () => {
	test("subdomain input and local validation", () => {
		expect(normalizeSubdomainInput("My Server!")).toBe("myserver");
		expect(localSubdomainError("ab")).toContain("at least");
		expect(localSubdomainError("-abc")).not.toBeNull();
		expect(localSubdomainError("admin")).toBe("This name is reserved");
		expect(localSubdomainError("mc-ab12cd")).toBe("This name is reserved");
		expect(localSubdomainError("castle")).toBeNull();
	});

	test("availability states", () => {
		expect(subdomainCheck("", null, undefined, false).state).toBe("idle");
		expect(subdomainCheck("castle", "castle", undefined, false).state).toBe(
			"unchanged"
		);
		expect(subdomainCheck("castle", null, undefined, true).state).toBe(
			"checking"
		);
		expect(
			subdomainCheck(
				"castle",
				null,
				{ available: false, hostname: null, label: "other", reason: "taken" },
				false
			).state
		).toBe("checking");
		expect(
			subdomainCheck(
				"castle",
				null,
				{
					available: true,
					hostname: "castle.play.example.com",
					label: "castle",
					reason: null,
				},
				false
			)
		).toEqual({ hostname: "castle.play.example.com", state: "available" });
		expect(
			subdomainCheck(
				"castle",
				null,
				{ available: false, hostname: null, label: "castle", reason: "taken" },
				false
			)
		).toEqual({ message: "Already taken", state: "unavailable" });
	});

	test("presets per game and toggling", () => {
		expect(presetsFor("minecraft-java")).toContain("geyser");
		expect(presetsFor("cs2")).toEqual([]);
		const on = togglePreset([], "geyser", true);
		expect(hasPreset(on, "geyser")).toBe(true);
		expect(togglePreset(on, "geyser", false)).toEqual([]);
	});

	test("custom ports are validated against the game", () => {
		const game = GAMES["minecraft-java"];
		const ok = addCustomPort(game, [], {
			label: "Dynmap",
			port: "8123",
			protocol: "tcp",
		});
		expect(ok.ok).toBe(true);
		expect(
			addCustomPort(game, [], { label: "", port: "2022", protocol: "tcp" })
		).toEqual({ message: "Port 2022 is reserved", ok: false });
		expect(
			addCustomPort(game, [], { label: "", port: "25565", protocol: "udp" }).ok
		).toBe(false);
		expect(
			addCustomPort(game, [], { label: "", port: "80", protocol: "tcp" }).ok
		).toBe(false);
		expect(
			addCustomPort(game, [], { label: "", port: "abc", protocol: "tcp" })
		).toEqual({ message: "Enter a port number", ok: false });
		const full = Array.from({ length: MAX_EXTRA_PORTS }, (_, index) => ({
			label: `p${index}`,
			port: 9000 + index,
			protocol: "tcp" as const,
		}));
		expect(
			addCustomPort(game, full, { label: "", port: "9100", protocol: "tcp" }).ok
		).toBe(false);
	});

	test("dirty check ignores order", () => {
		const saved = [
			{
				label: "Geyser (Bedrock)",
				port: 19_132,
				preset: "geyser" as const,
				protocol: "udp" as const,
			},
			{ label: "Dynmap", port: 8123, preset: null, protocol: "tcp" as const },
		];
		const inputs = portInputs(saved);
		expect(portsChanged(saved, [...inputs].reverse())).toBe(false);
		expect(portsChanged(saved, inputs.slice(1))).toBe(true);
	});

	test("public page path and badge embed code", () => {
		expect(publicStatusPath({ subdomain: null })).toBeNull();
		expect(publicStatusPath({ subdomain: "castle" })).toBe("/s/castle");
		const code = badgeEmbedCode(
			"https://api.example.com/api/public/servers/castle/badge.svg",
			"https://example.com/s/castle",
			'My "Castle" <3'
		);
		expect(code.markdown).toBe(
			"[![My Castle 3 status](https://api.example.com/api/public/servers/castle/badge.svg)](https://example.com/s/castle)"
		);
		expect(code.html).not.toContain("<3");
	});
});
