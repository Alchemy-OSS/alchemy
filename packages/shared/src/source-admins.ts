import { z } from "zod";

import type { ModFramework } from "./source-mods";

/**
 * Game admins of a Source server, edited from the Mods tab.
 *
 * - SourceMod (TF2, Left 4 Dead 2) reads `configs/admins_simple.ini`: one
 *   line per admin, `"identity" "[immunity:]flags"`. Docs:
 *   https://wiki.alliedmods.net/Adding_Admins_(SourceMod)
 * - CounterStrikeSharp (CS2) reads `configs/admins.json`: one object per
 *   admin with `identity` (SteamID64), `flags` and `immunity`. Docs:
 *   https://docs.cssharp.dev/docs/admin-framework/defining-admins.html
 *
 * The panel manages the entries it understands (a Steam ID with plain
 * flags). Every other line or entry (groups, IP or name identities, admin
 * passwords, comments) is kept exactly as it is.
 */

/** First SteamID64 of an individual account in the public universe. */
// BigInt() calls, not literals: the web app compiles for a target older than ES2020.
const STEAM64_BASE = BigInt("76561197960265728");
const STEAM64 = /^7656119\d{10}$/;
const STEAM2 = /^STEAM_[0-5]:([01]):(\d{1,10})$/i;
const STEAM3 = /^\[?U:1:(\d{1,10})\]?$/i;
const PROFILE_URL =
	/^https?:\/\/steamcommunity\.com\/profiles\/(7656119\d{10})\/?$/i;
const MAX_ACCOUNT_ID = BigInt(0xff_ff_ff_ff);
const ZERO = BigInt(0);
const TWO = BigInt(2);

/**
 * A SteamID64 from anything a person pastes: a SteamID64, `STEAM_0:1:2`,
 * `[U:1:5]` or a steamcommunity.com/profiles link. Null when it is none
 * of them (custom profile names need a Steam lookup and are not accepted).
 */
export function parseSteamId(input: string): string | null {
	const text = input.trim();
	const url = PROFILE_URL.exec(text);
	if (url?.[1]) {
		return url[1];
	}
	if (STEAM64.test(text)) {
		return BigInt(text) - STEAM64_BASE <= MAX_ACCOUNT_ID ? text : null;
	}
	const steam2 = STEAM2.exec(text);
	if (steam2?.[1] && steam2[2]) {
		const account = BigInt(steam2[2]) * TWO + BigInt(steam2[1]);
		return account <= MAX_ACCOUNT_ID
			? (STEAM64_BASE + account).toString()
			: null;
	}
	const steam3 = STEAM3.exec(text);
	if (steam3?.[1]) {
		const account = BigInt(steam3[1]);
		return account > ZERO && account <= MAX_ACCOUNT_ID
			? (STEAM64_BASE + account).toString()
			: null;
	}
	return null;
}

/** `STEAM_0:Y:Z` of a SteamID64 (SourceMod ignores the universe digit). */
export function toSteam2(steamId64: string): string {
	const account = BigInt(steamId64) - STEAM64_BASE;
	return `STEAM_0:${account % TWO}:${account / TWO}`;
}

export const MAX_IMMUNITY = 100;

export const SourceAdminRoleSchema = z.enum([
	"root",
	"admin",
	"reserved",
	"custom",
]);
export type SourceAdminRole = z.infer<typeof SourceAdminRoleSchema>;

export const SourceAdminSchema = z.object({
	/**
	 * Only read for `role: "custom"`. SourceMod: flag letters (`abcd`).
	 * CounterStrikeSharp: flags separated by commas (`@css/kick,@css/ban`).
	 */
	flags: z.string().trim().max(400).default(""),
	/** Higher immunity protects from admins with a lower one (0 to 100). */
	immunity: z.number().int().min(0).max(MAX_IMMUNITY).default(0),
	/** A label for people; never read by the game. */
	name: z.string().trim().max(64).default(""),
	role: SourceAdminRoleSchema,
	steamId64: z.string().regex(STEAM64, "Not a SteamID64"),
});
export type SourceAdmin = z.infer<typeof SourceAdminSchema>;
export type SourceAdminInput = z.input<typeof SourceAdminSchema>;

export const MAX_SOURCE_ADMINS = 200;

/** Flags of the fixed roles. `custom` carries its own. */
export const SOURCE_ADMIN_ROLES: Record<
	Exclude<SourceAdminRole, "custom">,
	{
		counterstrikesharp: string[];
		description: string;
		immunity: number;
		label: string;
		sourcemod: string;
	}
> = {
	admin: {
		counterstrikesharp: [
			"@css/generic",
			"@css/kick",
			"@css/ban",
			"@css/unban",
			"@css/slay",
			"@css/changemap",
			"@css/chat",
			"@css/vote",
		],
		description: "Kick, ban, slay, change the map, admin chat and votes.",
		immunity: 50,
		label: "Admin",
		sourcemod: "bcdefgjk",
	},
	reserved: {
		counterstrikesharp: ["@css/reservation"],
		description: "A reserved slot and nothing else.",
		immunity: 0,
		label: "Reserved slot",
		sourcemod: "a",
	},
	root: {
		counterstrikesharp: ["@css/root"],
		description: "Every command, and cannot be targeted by other admins.",
		immunity: 99,
		label: "Owner",
		sourcemod: "z",
	},
};

const SM_FLAGS = /^[a-tz]{1,21}$/;
const CSS_FLAG = /^[@#][\w-]{1,32}\/[\w-]{1,48}$/;
const FLAG_SEPARATOR = /[\s,]+/;

/** Flags of a custom CounterStrikeSharp admin as a list (empty when invalid). */
export function cssFlagList(flags: string): string[] {
	const list = flags.split(FLAG_SEPARATOR).filter((flag) => flag.length > 0);
	return list.length > 0 && list.every((flag) => CSS_FLAG.test(flag))
		? [...new Set(list)]
		: [];
}

/** Why an admin cannot be saved for `framework`, or null when it is fine. */
export function sourceAdminProblem(
	admin: Pick<SourceAdmin, "flags" | "role">,
	framework: ModFramework
): string | null {
	if (admin.role !== "custom") {
		return null;
	}
	if (framework === "sourcemod") {
		return SM_FLAGS.test(admin.flags)
			? null
			: "Custom flags are SourceMod flag letters, for example bcd";
	}
	return cssFlagList(admin.flags).length > 0
		? null
		: "Custom flags look like @css/kick, separated by commas";
}

function smFlags(admin: SourceAdmin): string {
	return admin.role === "custom"
		? admin.flags
		: SOURCE_ADMIN_ROLES[admin.role].sourcemod;
}

function roleOfSmFlags(flags: string): SourceAdminRole {
	for (const role of ["root", "admin", "reserved"] as const) {
		if (SOURCE_ADMIN_ROLES[role].sourcemod === flags) {
			return role;
		}
	}
	return "custom";
}

// "identity" "flags", an optional third field, an optional // comment.
const SIMPLE_LINE =
	/^\s*"([^"]+)"\s+"([^"]*)"(\s+"[^"]*")?\s*(?:\/\/\s*(.*?))?\s*$/;
const SM_FLAG_FIELD = /^(?:(\d{1,3}):)?([a-tz]{1,21})$/;
const NAME_UNSAFE = /["\r\n\t]|\/\//g;
const LINE_BREAK = /\r?\n/;

export interface ParsedAdmins<Other> {
	admins: SourceAdmin[];
	/** What the panel does not manage; written back untouched. */
	other: Other;
}

/** Read `admins_simple.ini`. Lines the panel cannot manage land in `other`. */
export function parseAdminsSimple(text: string): ParsedAdmins<string[]> {
	const admins: SourceAdmin[] = [];
	const other: string[] = [];
	const seen = new Set<string>();
	for (const line of text.split(LINE_BREAK)) {
		const match = SIMPLE_LINE.exec(line);
		const steamId64 = match?.[1] ? parseSteamId(match[1]) : null;
		const flags = match ? SM_FLAG_FIELD.exec(match[2] ?? "") : null;
		const immunity = Number(flags?.[1] ?? 0);
		// A third field is an admin password: not managed here.
		if (
			!(match && steamId64 && flags?.[2]) ||
			match[3] ||
			immunity > MAX_IMMUNITY ||
			seen.has(steamId64)
		) {
			other.push(line);
			continue;
		}
		seen.add(steamId64);
		const role = roleOfSmFlags(flags[2]);
		admins.push({
			flags: role === "custom" ? flags[2] : "",
			immunity,
			name: (match[4] ?? "").slice(0, 64),
			role,
			steamId64,
		});
	}
	while (other.length > 0 && other.at(-1)?.trim() === "") {
		other.pop();
	}
	return { admins, other };
}

/** Write `admins_simple.ini`: the unmanaged lines first, then one line per admin. */
export function serializeAdminsSimple(
	admins: readonly SourceAdmin[],
	other: readonly string[]
): string {
	const lines = [...other];
	if (lines.length > 0 && admins.length > 0) {
		lines.push("");
	}
	for (const admin of admins) {
		const name = admin.name.replace(NAME_UNSAFE, " ").trim();
		lines.push(
			`"${toSteam2(admin.steamId64)}"\t"${admin.immunity}:${smFlags(admin)}"${name ? `\t// ${name}` : ""}`
		);
	}
	return `${lines.join("\n")}\n`;
}

const CssAdminEntry = z.object({
	flags: z.array(z.string()),
	identity: z.string(),
	immunity: z.number().int().min(0).max(MAX_IMMUNITY).optional(),
});
/** Keys of an entry the panel can write back without losing anything. */
const CSS_MANAGED_KEYS = new Set(["flags", "identity", "immunity"]);

function roleOfCssFlags(flags: readonly string[]): SourceAdminRole {
	const sorted = [...flags].sort().join(",");
	for (const role of ["root", "admin", "reserved"] as const) {
		const preset = [...SOURCE_ADMIN_ROLES[role].counterstrikesharp].sort();
		if (preset.join(",") === sorted) {
			return role;
		}
	}
	return "custom";
}

/**
 * Read CounterStrikeSharp's `admins.json`. Null when the file is not a JSON
 * object (the caller must then refuse to overwrite it).
 */
export function parseCssAdmins(
	text: string
): ParsedAdmins<Record<string, unknown>> | null {
	let parsed: unknown;
	try {
		parsed = text.trim() === "" ? {} : JSON.parse(text);
	} catch {
		return null;
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		return null;
	}
	const admins: SourceAdmin[] = [];
	const other: Record<string, unknown> = {};
	const seen = new Set<string>();
	for (const [name, value] of Object.entries(parsed)) {
		const entry = CssAdminEntry.safeParse(value);
		const steamId64 = entry.success ? parseSteamId(entry.data.identity) : null;
		const plain =
			typeof value === "object" &&
			value !== null &&
			Object.keys(value).every((key) => CSS_MANAGED_KEYS.has(key));
		if (
			!(entry.success && steamId64 && plain) ||
			seen.has(steamId64) ||
			!entry.data.flags.every((flag) => CSS_FLAG.test(flag))
		) {
			other[name] = value;
			continue;
		}
		seen.add(steamId64);
		const role = roleOfCssFlags(entry.data.flags);
		admins.push({
			flags: role === "custom" ? entry.data.flags.join(",") : "",
			immunity: entry.data.immunity ?? 0,
			name: name === steamId64 ? "" : name.slice(0, 64),
			role,
			steamId64,
		});
	}
	return { admins, other };
}

/** Write `admins.json`: the unmanaged entries first, then one per admin. */
export function serializeCssAdmins(
	admins: readonly SourceAdmin[],
	other: Readonly<Record<string, unknown>>
): string {
	const out: Record<string, unknown> = { ...other };
	for (const admin of admins) {
		let key = admin.name || admin.steamId64;
		if (key in out) {
			key = `${key} (${admin.steamId64})`;
		}
		out[key] = {
			flags:
				admin.role === "custom"
					? cssFlagList(admin.flags)
					: SOURCE_ADMIN_ROLES[admin.role].counterstrikesharp,
			identity: admin.steamId64,
			immunity: admin.immunity,
		};
	}
	return `${JSON.stringify(out, null, 2)}\n`;
}

/**
 * Console command that makes a running server read the admin file again.
 * CounterStrikeSharp has none: its admins load when the server starts.
 */
export const RELOAD_ADMINS_COMMAND: Partial<Record<ModFramework, string>> = {
	sourcemod: "sm_reloadadmins",
};

export const SourceAdminsResponseSchema = z.object({
	admins: z.array(SourceAdminSchema),
	/** The admin file, relative to the data root. */
	path: z.string(),
	/** Lines or entries in the file that the panel leaves alone. */
	unmanaged: z.number(),
});
export type SourceAdminsResponse = z.infer<typeof SourceAdminsResponseSchema>;

export const SaveSourceAdminsInputSchema = z.object({
	admins: z.array(SourceAdminSchema).max(MAX_SOURCE_ADMINS),
});
export type SaveSourceAdminsInput = z.input<typeof SaveSourceAdminsInputSchema>;

export const SaveSourceAdminsResponseSchema = SourceAdminsResponseSchema.extend(
	{
		/** True when the running server was told to read the file again. */
		reloaded: z.boolean(),
	}
);
export type SaveSourceAdminsResponse = z.infer<
	typeof SaveSourceAdminsResponseSchema
>;
