import { describe, expect, test } from "bun:test";

import type { GameVariable } from "@alchemy/shared/games";

import {
	addressHost,
	portAddress,
	sftpCommand,
	sftpUrl,
} from "./settings-connect";
import {
	type DraftState,
	joinWords,
	restartFollowUp,
	summarizeDrafts,
} from "./settings-drafts";
import {
	CUSTOM_ROLE,
	inviteEmailError,
	isValidInviteEmail,
	permissionSummary,
	permissionsForRole,
	roleChoices,
	roleLabel,
	seatsUsed,
} from "./settings-members";
import {
	planCompareRows,
	planPlainLine,
	planSpecsLine,
} from "./settings-plan";
import {
	activeSectionId,
	matchesSectionItself,
	matchSections,
	neighbourSectionId,
	SETTINGS_SECTIONS,
	searchTokens,
	sectionIdFromHash,
} from "./settings-sections";
import {
	canResetToDefault,
	changedVariables,
	countDifferingFromDefault,
	defaultLabel,
	differsFromDefault,
	initialVariableValues,
	SECRET_MASK,
	VARIABLE_MAX_CHARS,
	variableError,
	variableErrors,
	variablesApply,
	visibleVariables,
} from "./settings-variables";

function variable(
	partial: Partial<GameVariable> & Pick<GameVariable, "key">
): GameVariable {
	return {
		default: "",
		label: partial.key,
		requiresRestart: true,
		type: "string",
		userEditable: true,
		...partial,
	};
}

const MAX_PLAYERS = variable({
	default: "20",
	description: "How many people can join",
	key: "MAX_PLAYERS",
	label: "Max players",
	type: "number",
});
const DIFFICULTY = variable({
	default: "easy",
	key: "DIFFICULTY",
	label: "Difficulty",
	options: ["peaceful", "easy", "normal", "hard"],
	type: "enum",
});
const PVP = variable({
	default: "true",
	key: "PVP",
	label: "PvP",
	type: "boolean",
});
const RCON = variable({
	key: "RCON_PASSWORD",
	label: "RCON password",
	type: "secret",
});
const IMAGE = variable({
	default: "java21",
	key: "IMAGE",
	label: "Image",
	userEditable: false,
});
const VARIABLES = [MAX_PLAYERS, DIFFICULTY, PVP, RCON, IMAGE];

describe("settings sections", () => {
	test("every section has its own id", () => {
		const ids = SETTINGS_SECTIONS.map((section) => section.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	test("deep links other screens already use still resolve", () => {
		for (const id of ["plan", "version", "ports", "static-ip"]) {
			expect(sectionIdFromHash(`#${id}`)).toBe(id);
		}
	});

	test("a hash resolves to a section, with or without the #", () => {
		expect(sectionIdFromHash("#members")).toBe("members");
		expect(sectionIdFromHash("Members ")).toBe("members");
		expect(sectionIdFromHash("#team")).toBe("members");
		expect(sectionIdFromHash("#danger-zone")).toBe("danger");
		expect(sectionIdFromHash("#hibernate")).toBe("sleep");
	});

	test("an empty, unknown or malformed hash names nothing", () => {
		expect(sectionIdFromHash("")).toBeNull();
		expect(sectionIdFromHash("#")).toBeNull();
		expect(sectionIdFromHash("#nope")).toBeNull();
		expect(sectionIdFromHash("#%E0%A4%A")).toBeNull();
	});

	test("search words are lowercased and split on spaces", () => {
		expect(searchTokens("  Max  Players ")).toEqual(["max", "players"]);
		expect(searchTokens("   ")).toEqual([]);
	});

	test("an empty search keeps every section", () => {
		expect(matchSections("", SETTINGS_SECTIONS).size).toBe(
			SETTINGS_SECTIONS.length
		);
	});

	test("search matches labels, keywords and what a section shows", () => {
		expect([...matchSections("webhook", SETTINGS_SECTIONS)]).toEqual([
			"notifications",
		]);
		expect([...matchSections("DANGER", SETTINGS_SECTIONS)]).toEqual(["danger"]);
		expect(matchSections("max_players", SETTINGS_SECTIONS).size).toBe(0);
		expect([
			...matchSections("max_players", SETTINGS_SECTIONS, {
				variables: ["Max players MAX_PLAYERS"],
			}),
		]).toEqual(["variables"]);
	});

	test("every word of the search has to match", () => {
		expect([...matchSections("custom domain", SETTINGS_SECTIONS)]).toEqual([
			"address",
		]);
		expect(matchSections("custom zebra", SETTINGS_SECTIONS).size).toBe(0);
	});

	test("a search that names the section shows all of its rows", () => {
		const variables = SETTINGS_SECTIONS.find((s) => s.id === "variables");
		expect(matchesSectionItself("startup", variables)).toBe(true);
		expect(matchesSectionItself("max players", variables)).toBe(false);
		expect(matchesSectionItself("", variables)).toBe(true);
		expect(matchesSectionItself("anything", undefined)).toBe(true);
	});

	test("the section in view is the last one past the line", () => {
		const positions = [
			{ id: "general", top: -400 },
			{ id: "version", top: 90 },
			{ id: "variables", top: 600 },
		];
		expect(activeSectionId(positions, 120)).toBe("version");
		expect(activeSectionId(positions, -500)).toBe("general");
		expect(activeSectionId(positions, 120, true)).toBe("variables");
		expect(activeSectionId([], 120)).toBeNull();
	});

	test("next and previous section stay inside the list", () => {
		const ids = ["general", "version", "variables"];
		expect(neighbourSectionId(ids, "general", 1)).toBe("version");
		expect(neighbourSectionId(ids, "general", -1)).toBe("general");
		expect(neighbourSectionId(ids, "variables", 1)).toBe("variables");
		expect(neighbourSectionId(ids, null, 1)).toBe("general");
		expect(neighbourSectionId(ids, "gone", -1)).toBe("general");
		expect(neighbourSectionId([], "general", 1)).toBeNull();
	});
});

describe("startup variables", () => {
	test("form values are the saved override, else the default", () => {
		expect(initialVariableValues(VARIABLES, { MAX_PLAYERS: "50" })).toEqual({
			DIFFICULTY: "easy",
			IMAGE: "java21",
			MAX_PLAYERS: "50",
			PVP: "true",
			RCON_PASSWORD: "",
		});
	});

	test("numbers, options, length and line breaks are checked", () => {
		expect(variableError(MAX_PLAYERS, "20")).toBeNull();
		expect(variableError(MAX_PLAYERS, "")).toBeNull();
		expect(variableError(MAX_PLAYERS, "-1.5")).toBeNull();
		expect(variableError(MAX_PLAYERS, "lots")).toBe("Enter a number, like 20");
		expect(variableError(DIFFICULTY, "hard")).toBeNull();
		expect(variableError(DIFFICULTY, "brutal")).toBe("Pick one of the options");
		expect(variableError(IMAGE, "a\nb")).toBe("Use a single line");
		expect(variableError(IMAGE, "x".repeat(VARIABLE_MAX_CHARS))).toBeNull();
		expect(variableError(IMAGE, "x".repeat(VARIABLE_MAX_CHARS + 1))).toBe(
			`Use at most ${VARIABLE_MAX_CHARS} characters`
		);
	});

	test("a saved secret is never an error", () => {
		expect(variableError(RCON, SECRET_MASK)).toBeNull();
	});

	test("only keys with a problem carry an error", () => {
		expect(
			variableErrors(VARIABLES, { DIFFICULTY: "easy", MAX_PLAYERS: "x" })
		).toEqual({ MAX_PLAYERS: "Enter a number, like 20" });
	});

	test("a value differs from the default, a secret never does", () => {
		expect(differsFromDefault(MAX_PLAYERS, "20")).toBe(false);
		expect(differsFromDefault(MAX_PLAYERS, "40")).toBe(true);
		expect(differsFromDefault(RCON, SECRET_MASK)).toBe(false);
		expect(
			countDifferingFromDefault(VARIABLES, {
				DIFFICULTY: "hard",
				IMAGE: "java21",
				MAX_PLAYERS: "40",
				PVP: "true",
				RCON_PASSWORD: SECRET_MASK,
			})
		).toBe(2);
	});

	test("reset to default is offered only where it does something", () => {
		expect(canResetToDefault(MAX_PLAYERS, "40")).toBe(true);
		expect(canResetToDefault(MAX_PLAYERS, "20")).toBe(false);
		expect(canResetToDefault(MAX_PLAYERS, "40", true)).toBe(false);
		expect(canResetToDefault(IMAGE, "java17")).toBe(false);
	});

	test("defaults read as words", () => {
		expect(defaultLabel(PVP)).toBe("on");
		expect(defaultLabel({ ...PVP, default: "false" })).toBe("off");
		expect(defaultLabel(RCON)).toBe("empty");
		expect(defaultLabel(MAX_PLAYERS)).toBe("20");
	});

	test("unsaved edits are the editable values that differ from the saved ones", () => {
		const baseline = initialVariableValues(VARIABLES, {});
		const values = { ...baseline, IMAGE: "java17", MAX_PLAYERS: "40" };
		expect(changedVariables(VARIABLES, baseline, values)).toEqual({
			MAX_PLAYERS: "40",
		});
		expect(changedVariables(VARIABLES, baseline, values, true)).toEqual({});
		expect(changedVariables(VARIABLES, baseline, baseline)).toEqual({});
	});

	test("search narrows the rows by label, key or description", () => {
		const keys = (rows: GameVariable[]) => rows.map((row) => row.key);
		expect(keys(visibleVariables(VARIABLES, { query: "max" }))).toEqual([
			"MAX_PLAYERS",
		]);
		expect(keys(visibleVariables(VARIABLES, { query: "rcon_pass" }))).toEqual([
			"RCON_PASSWORD",
		]);
		expect(keys(visibleVariables(VARIABLES, { query: "people join" }))).toEqual(
			["MAX_PLAYERS"]
		);
	});

	test("a search that names no row keeps them all", () => {
		expect(visibleVariables(VARIABLES, { query: "startup" })).toHaveLength(
			VARIABLES.length
		);
		expect(visibleVariables(VARIABLES)).toHaveLength(VARIABLES.length);
	});

	test("changed only keeps the rows that differ from the default", () => {
		const values = { ...initialVariableValues(VARIABLES, {}), PVP: "false" };
		expect(
			visibleVariables(VARIABLES, { onlyChanged: true, values }).map(
				(row) => row.key
			)
		).toEqual(["PVP"]);
		expect(
			visibleVariables(VARIABLES, {
				onlyChanged: true,
				values: initialVariableValues(VARIABLES, {}),
			})
		).toHaveLength(VARIABLES.length);
	});

	test("a running server restarts, a stopped one waits for the next start", () => {
		expect(variablesApply("running")).toBe("restarts");
		expect(variablesApply("starting")).toBe("restarts");
		expect(variablesApply("stopped")).toBe("next-start");
		expect(variablesApply(undefined)).toBe("next-start");
	});
});

function draft(partial: Partial<DraftState> & Pick<DraftState, "id">): DraftState {
	return {
		dirty: true,
		invalid: false,
		label: partial.id,
		pending: false,
		...partial,
	};
}

describe("settings drafts", () => {
	test("words join with commas and a final and", () => {
		expect(joinWords([])).toBe("");
		expect(joinWords(["A"])).toBe("A");
		expect(joinWords(["A", "B"])).toBe("A and B");
		expect(joinWords(["A", "B", "C"])).toBe("A, B and C");
	});

	test("nothing dirty means nothing to save", () => {
		const summary = summarizeDrafts([
			draft({ dirty: false, id: "general", label: "General" }),
		]);
		expect(summary.dirty).toHaveLength(0);
		expect(summary.changes).toBe(0);
		expect(summary.where).toBe("");
		expect(summary.saveLabel).toBe("Save");
	});

	test("one dirty card is named in the bar and in the leave question", () => {
		const summary = summarizeDrafts([
			draft({ dirty: false, id: "general", label: "General" }),
			draft({ changes: 3, id: "variables", label: "Startup variables" }),
		]);
		expect(summary.where).toBe("Startup variables");
		expect(summary.guardLabel).toBe("Startup variables");
		expect(summary.changes).toBe(3);
	});

	test("several dirty cards are counted together", () => {
		const summary = summarizeDrafts([
			draft({ id: "general", label: "General" }),
			draft({ changes: 2, id: "variables", label: "Startup variables" }),
			draft({ id: "ports", label: "Extra ports" }),
		]);
		expect(summary.where).toBe("General, Startup variables and Extra ports");
		expect(summary.guardLabel).toBe("your settings");
		expect(summary.changes).toBe(4);
	});

	test("more than three cards are only counted", () => {
		const summary = summarizeDrafts(
			["a", "b", "c", "d"].map((id) => draft({ id }))
		);
		expect(summary.where).toBe("4 sections");
	});

	test("a restart is named on the save button only when a dirty card needs it", () => {
		expect(
			summarizeDrafts([draft({ id: "variables", restarts: true })]).saveLabel
		).toBe("Save and restart");
		expect(
			summarizeDrafts([
				draft({ dirty: false, id: "variables", restarts: true }),
				draft({ id: "general" }),
			]).saveLabel
		).toBe("Save");
	});

	test("invalid counts only on dirty cards, pending on any", () => {
		const summary = summarizeDrafts([
			draft({ dirty: false, id: "sleep", invalid: true }),
			draft({ id: "general" }),
			draft({ dirty: false, id: "ports", pending: true }),
		]);
		expect(summary.invalid).toBe(false);
		expect(summary.pending).toBe(true);
		expect(
			summarizeDrafts([draft({ id: "sleep", invalid: true })]).invalid
		).toBe(true);
	});

	test("the restart follow-up names what waits, once", () => {
		expect(
			restartFollowUp(
				[
					{ needsRestart: true, what: "the new ports" },
					undefined,
					{ needsRestart: true, what: "the new ports" },
					{ needsRestart: true },
				],
				"running"
			)
		).toBe(
			"Saved. Restart the server to apply the new ports and your changes."
		);
	});

	test("no follow-up when nothing waits or the server is not running", () => {
		expect(restartFollowUp([{}, undefined], "running")).toBeNull();
		expect(
			restartFollowUp([{ needsRestart: true, what: "the new ports" }], "stopped")
		).toBeNull();
		expect(restartFollowUp([{ needsRestart: true }], undefined)).toBeNull();
	});
});

describe("settings members", () => {
	test("roles are named after the matching preset", () => {
		expect(roleLabel("owner", [])).toBe("Owner");
		expect(roleLabel("member", ["console.read", "files.read"])).toBe("Viewer");
		expect(
			roleLabel("member", ["console.write", "files.read", "power", "players"])
		).toBe("Operator");
		expect(roleLabel("member", ["backups"])).toBe(CUSTOM_ROLE);
	});

	test("the summary says what a member can do in one sentence", () => {
		expect(permissionSummary("owner", [])).toBe(
			"Can do everything, including billing and deleting the server."
		);
		expect(permissionSummary("member", [])).toBe("Has no permissions yet.");
		expect(permissionSummary("member", ["console.read", "files.read"])).toBe(
			"Can view the console and view files."
		);
	});

	test("a permission that another one covers is left out", () => {
		const summary = permissionSummary("member", ["console.write", "files.write"]);
		expect(summary).toContain("run commands");
		expect(summary).toContain("change files");
		expect(summary).not.toContain("view the console");
		expect(summary).not.toContain("view files");
	});

	test("an admin is summed up, not listed", () => {
		const admin = permissionsForRole("Admin") ?? [];
		expect(permissionSummary("member", admin)).toBe(
			"Can do everything except billing and deleting the server."
		);
	});

	test("role choices end with Custom, which has no fixed permissions", () => {
		expect(roleChoices()).toEqual(["Viewer", "Operator", "Admin", CUSTOM_ROLE]);
		expect(permissionsForRole(CUSTOM_ROLE)).toBeNull();
		expect(permissionsForRole("Viewer")).toEqual(["console.read", "files.read"]);
	});

	test("seats count members besides the owner and open invites", () => {
		expect(
			seatsUsed(
				[{ role: "owner" }, { role: "member" }, { role: "member" }],
				[{ status: "pending" }, { status: "accepted" }, { status: "revoked" }]
			)
		).toBe(3);
	});

	test("an invite email is checked before sending", () => {
		expect(inviteEmailError("", [])).toBeNull();
		expect(inviteEmailError("sam", [])).toBe("Enter a full email address");
		expect(inviteEmailError("Sam@Example.com", ["sam@example.com"])).toBe(
			"This person already has access"
		);
		expect(inviteEmailError(" sam@example.com ", [])).toBeNull();
		expect(isValidInviteEmail("sam@example.com")).toBe(true);
		expect(isValidInviteEmail("sam@example")).toBe(false);
	});
});

const SMALL = {
	dedicatedCpu: false,
	diskGb: 40,
	memoryMb: 4096,
	priceHourlyCents: 2,
	priceMonthlyCents: 800,
	vcpu: 2,
	volumeGb: 15,
};
const LARGE = {
	dedicatedCpu: false,
	diskGb: 80,
	memoryMb: 8192,
	priceHourlyCents: 4,
	priceMonthlyCents: 1600,
	vcpu: 4,
	volumeGb: 30,
};

describe("settings plan", () => {
	test("a plan reads as memory and storage", () => {
		expect(planPlainLine(SMALL)).toBe("4 GB memory · 15 GB storage");
		expect(planSpecsLine(SMALL)).toBe("2 shared vCPU · 40 GB system disk");
		expect(planSpecsLine({ ...SMALL, dedicatedCpu: true })).toBe(
			"2 vCPU · 40 GB system disk"
		);
	});

	test("a subscription compares memory, storage and the monthly price", () => {
		const rows = planCompareRows(SMALL, LARGE, "subscription");
		expect(rows.map((row) => row.label)).toEqual([
			"Memory",
			"Storage",
			"Price",
		]);
		expect(rows[0]).toEqual({
			direction: "up",
			from: "4 GB",
			label: "Memory",
			to: "8 GB",
		});
		expect(rows[2]?.from).toBe("$8.00/mo");
		expect(rows[2]?.to).toBe("$16.00/mo");
	});

	test("usage billing compares the hourly price, free has no price row", () => {
		expect(planCompareRows(SMALL, LARGE, "usage").at(-1)?.label).toBe(
			"Price while running"
		);
		expect(
			planCompareRows(SMALL, LARGE, "free").map((row) => row.label)
		).toEqual(["Memory", "Storage"]);
	});

	test("specs add CPU and the system disk", () => {
		const rows = planCompareRows(SMALL, LARGE, "subscription", { specs: true });
		expect(rows.map((row) => row.label)).toEqual([
			"Memory",
			"Storage",
			"CPU",
			"System disk",
			"Price",
		]);
	});

	test("moving down keeps the larger storage and says so", () => {
		const rows = planCompareRows(LARGE, SMALL, "subscription", {
			keepsLargerStorage: true,
		});
		expect(rows[0]?.direction).toBe("down");
		expect(rows[1]).toEqual({
			direction: "same",
			from: "30 GB",
			label: "Storage",
			to: "30 GB (kept)",
		});
	});
});

describe("settings connect", () => {
	test("the host of an address drops the port", () => {
		expect(addressHost("play.example.com:25565")).toBe("play.example.com");
		expect(addressHost("play.example.com")).toBe("play.example.com");
		expect(addressHost(" 203.0.113.7:25565 ")).toBe("203.0.113.7");
		expect(addressHost("[2001:db8::1]:25565")).toBe("[2001:db8::1]");
		expect(addressHost("2001:db8::1")).toBe("2001:db8::1");
		expect(addressHost("")).toBeNull();
		expect(addressHost(null)).toBeNull();
	});

	test("an extra port gets the server's host", () => {
		expect(portAddress("play.example.com", 8123)).toBe("play.example.com:8123");
		expect(portAddress(null, 8123)).toBeNull();
	});

	test("the SFTP command and link need a host and a username", () => {
		const target = { host: "sftp.example.com", port: 2022, username: "sam.6b09" };
		expect(sftpCommand(target)).toBe("sftp -P 2022 sam.6b09@sftp.example.com");
		expect(sftpUrl(target)).toBe("sftp://sam.6b09@sftp.example.com:2022");
		expect(sftpUrl({ ...target, username: "sam@example.com" })).toBe(
			"sftp://sam%40example.com@sftp.example.com:2022"
		);
		expect(sftpCommand({ ...target, username: null })).toBeNull();
		expect(sftpUrl({ ...target, host: null })).toBeNull();
	});
});
