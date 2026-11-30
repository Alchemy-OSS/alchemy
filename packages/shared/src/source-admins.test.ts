import { describe, expect, test } from "bun:test";

import {
	parseAdminsSimple,
	parseCssAdmins,
	parseSteamId,
	SaveSourceAdminsInputSchema,
	type SourceAdmin,
	serializeAdminsSimple,
	serializeCssAdmins,
	sourceAdminProblem,
	toSteam2,
} from "./source-admins";

// One real account in every notation Steam uses.
const ID64 = "76561197960287930";
const STEAM2 = "STEAM_0:0:11101";
const STEAM3 = "[U:1:22202]";

function admin(overrides: Partial<SourceAdmin> = {}): SourceAdmin {
	return {
		flags: "",
		immunity: 99,
		name: "",
		role: "root",
		steamId64: ID64,
		...overrides,
	};
}

describe("Steam ids", () => {
	test("every notation of one account gives the same SteamID64", () => {
		for (const input of [
			ID64,
			STEAM2,
			"steam_1:0:11101",
			STEAM3,
			"U:1:22202",
			`https://steamcommunity.com/profiles/${ID64}/`,
			`  ${ID64}  `,
		]) {
			expect(parseSteamId(input)).toBe(ID64);
		}
		expect(toSteam2(ID64)).toBe(STEAM2);
	});

	test("anything else is refused", () => {
		for (const input of [
			"",
			"gabelogannewell",
			"https://steamcommunity.com/id/gabelogannewell",
			"7656119796028793", // one digit short
			"86561197960287930", // not an individual account
			"STEAM_0:2:11101",
			"[U:1:0]",
			"[G:1:22202]", // a group, not a player
			'STEAM_0:0:11101" "99:z',
		]) {
			expect(parseSteamId(input)).toBeNull();
		}
	});
});

describe("admins_simple.ini", () => {
	const FILE = [
		"// This file is a quick admin file reader.",
		'//  "STEAM_0:1:16"\t\t"bce"',
		"",
		'"STEAM_0:0:11101"\t"99:z"\t// Gabe',
		'"[U:1:5]" "50:bcdefgjk"',
		'"STEAM_0:1:7" "bce"',
		'"!127.0.0.1" "99:z"',
		'"BAILOPAN" "abc" "Gab3n"',
		'"STEAM_0:1:9" "@Full Admins"',
		"",
	].join("\n");

	test("Steam ids with plain flags are read, with their role", () => {
		const { admins } = parseAdminsSimple(FILE);
		expect(admins).toEqual([
			{ flags: "", immunity: 99, name: "Gabe", role: "root", steamId64: ID64 },
			{
				flags: "",
				immunity: 50,
				name: "",
				role: "admin",
				steamId64: "76561197960265733",
			},
			{
				flags: "bce",
				immunity: 0,
				name: "",
				role: "custom",
				steamId64: "76561197960265743",
			},
		]);
	});

	test("comments, IP and name admins, passwords and groups are not touched", () => {
		const { other } = parseAdminsSimple(FILE);
		expect(other).toEqual([
			"// This file is a quick admin file reader.",
			'//  "STEAM_0:1:16"\t\t"bce"',
			"",
			'"!127.0.0.1" "99:z"',
			'"BAILOPAN" "abc" "Gab3n"',
			'"STEAM_0:1:9" "@Full Admins"',
		]);
	});

	test("saving keeps the unmanaged lines and reads back the same admins", () => {
		const parsed = parseAdminsSimple(FILE);
		const text = serializeAdminsSimple(parsed.admins, parsed.other);
		const again = parseAdminsSimple(text);
		expect(again.admins).toEqual(parsed.admins);
		expect(again.other).toEqual(parsed.other);
		expect(text.endsWith("\n")).toBe(true);
	});

	test("removing every admin leaves the rest of the file", () => {
		const parsed = parseAdminsSimple(FILE);
		const text = serializeAdminsSimple([], parsed.other);
		expect(parseAdminsSimple(text).admins).toEqual([]);
		expect(text).toContain('"BAILOPAN" "abc" "Gab3n"');
	});

	test("a name cannot add a line or an admin of its own", () => {
		const evil = admin({
			name: 'x"\n"STEAM_0:1:1" "99:z" // gotcha',
			role: "reserved",
		});
		const text = serializeAdminsSimple([evil], []);
		expect(text.trimEnd().split("\n")).toHaveLength(1);
		const { admins, other } = parseAdminsSimple(text);
		expect(other).toEqual([]);
		expect(admins).toHaveLength(1);
		expect(admins[0]?.role).toBe("reserved");
		expect(admins[0]?.steamId64).toBe(ID64);
	});

	test("the same player twice is only managed once", () => {
		const { admins, other } = parseAdminsSimple(
			`"${STEAM2}" "99:z"\n"${STEAM3}" "0:a"\n`
		);
		expect(admins).toHaveLength(1);
		expect(other).toEqual([`"${STEAM3}" "0:a"`]);
	});
});

describe("CounterStrikeSharp admins.json", () => {
	const FILE = JSON.stringify({
		Gabe: { flags: ["@css/root"], identity: ID64, immunity: 99 },
		Grouped: {
			groups: ["#css/admin"],
			identity: "76561197960265743",
		},
		Mod: {
			flags: ["@css/kick", "@css/ban"],
			identity: "76561197960265733",
		},
		Overrides: {
			command_overrides: { css_plugins: true },
			flags: ["@css/generic"],
			identity: "76561197960265744",
		},
	});

	test("plain entries are read, entries with groups or overrides are left alone", () => {
		const parsed = parseCssAdmins(FILE);
		expect(parsed?.admins).toEqual([
			{ flags: "", immunity: 99, name: "Gabe", role: "root", steamId64: ID64 },
			{
				flags: "@css/kick,@css/ban",
				immunity: 0,
				name: "Mod",
				role: "custom",
				steamId64: "76561197960265733",
			},
		]);
		expect(Object.keys(parsed?.other ?? {})).toEqual(["Grouped", "Overrides"]);
	});

	test("saving keeps the other entries exactly and reads back the same admins", () => {
		const parsed = parseCssAdmins(FILE);
		const text = serializeCssAdmins(parsed?.admins ?? [], parsed?.other ?? {});
		const again = parseCssAdmins(text);
		expect(again?.admins).toEqual(parsed?.admins);
		expect(again?.other).toEqual(parsed?.other);
	});

	test("a file that is not a JSON object is refused, never overwritten", () => {
		expect(parseCssAdmins("{ broken")).toBeNull();
		expect(parseCssAdmins("[]")).toBeNull();
		expect(parseCssAdmins('"text"')).toBeNull();
	});

	test("a missing or empty file is an empty list", () => {
		expect(parseCssAdmins("")).toEqual({ admins: [], other: {} });
	});

	test("an admin named like an unmanaged entry does not replace it", () => {
		const other = { Grouped: { groups: ["#css/admin"], identity: ID64 } };
		const text = serializeCssAdmins(
			[admin({ name: "Grouped", steamId64: "76561197960265733" })],
			other
		);
		const saved = JSON.parse(text) as Record<string, unknown>;
		expect(saved.Grouped).toEqual(other.Grouped);
		expect(Object.keys(saved)).toHaveLength(2);
	});
});

describe("custom flags", () => {
	test("SourceMod takes flag letters only", () => {
		expect(
			sourceAdminProblem({ flags: "bcd", role: "custom" }, "sourcemod")
		).toBeNull();
		for (const flags of ["", "99:z", "@Full Admins", 'b" "z', "xyz"]) {
			expect(
				sourceAdminProblem({ flags, role: "custom" }, "sourcemod")
			).not.toBeNull();
		}
	});

	test("CounterStrikeSharp takes @domain/flag names only", () => {
		expect(
			sourceAdminProblem(
				{ flags: "@css/kick, @css/ban", role: "custom" },
				"counterstrikesharp"
			)
		).toBeNull();
		for (const flags of ["", "bcd", "@css/", '@css/kick","x']) {
			expect(
				sourceAdminProblem({ flags, role: "custom" }, "counterstrikesharp")
			).not.toBeNull();
		}
	});

	test("the fixed roles need no flags", () => {
		expect(
			sourceAdminProblem({ flags: "", role: "root" }, "sourcemod")
		).toBeNull();
	});
});

describe("save input", () => {
	test("a SteamID64 is required, other notations are refused by the API", () => {
		expect(
			SaveSourceAdminsInputSchema.safeParse({
				admins: [{ role: "root", steamId64: ID64 }],
			}).success
		).toBe(true);
		expect(
			SaveSourceAdminsInputSchema.safeParse({
				admins: [{ role: "root", steamId64: STEAM2 }],
			}).success
		).toBe(false);
		expect(
			SaveSourceAdminsInputSchema.safeParse({
				admins: [{ immunity: 500, role: "root", steamId64: ID64 }],
			}).success
		).toBe(false);
	});
});
