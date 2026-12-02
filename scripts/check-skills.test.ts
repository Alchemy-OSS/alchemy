import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
	checkFrontMatter,
	checkListAgainstSource,
	checkSkill,
	nameInSource,
	namesUsed,
	parseToolNames,
	runSkillsCheck,
} from "./check-skills";

const skill = (name: string, description: string, body = "") =>
	`---\nname: ${name}\ndescription: ${description}\n---\n\n# Title\n${body}`;

const temps: string[] = [];
const tempRoot = () => {
	const dir = mkdtempSync(join(tmpdir(), "check-skills-"));
	temps.push(dir);
	return dir;
};
const put = (root: string, path: string, text: string) => {
	const full = join(root, path);
	mkdirSync(join(full, ".."), { recursive: true });
	writeFileSync(full, text);
};

afterAll(() => {
	for (const dir of temps) {
		rmSync(dir, { force: true, recursive: true });
	}
});

describe("the skills in this repository", () => {
	test("all pass: front matter, wording and every name listed", () => {
		const result = runSkillsCheck();
		expect(result.problems).toEqual([]);
		expect(result.skills).toEqual([
			"alchemy-buy-and-build",
			"alchemy-deploy-server",
			"alchemy-manage-server",
			"alchemy-self-host",
			"alchemy-setup",
			"alchemy-troubleshoot",
		]);
	});

	test("every name marked main is checked against this tree now", () => {
		const { notYetCheckable } = runSkillsCheck();
		expect(notYetCheckable.has("main")).toBe(false);
	});
});

describe("checkFrontMatter", () => {
	test("accepts a valid skill", () => {
		expect(
			checkFrontMatter("my-skill", skill("my-skill", "Does a thing."))
		).toEqual([]);
	});

	test("refuses a file without front matter", () => {
		expect(checkFrontMatter("my-skill", "# Just a title\n")).toContain(
			"no YAML front matter at the top"
		);
	});

	test("refuses a name that differs from the folder", () => {
		expect(checkFrontMatter("other", skill("my-skill", "x"))).toContain(
			'name "my-skill" differs from the folder "other"'
		);
	});

	test("refuses names outside the spec", () => {
		for (const bad of [
			"My-Skill",
			"-skill",
			"skill-",
			"my--skill",
			"a".repeat(65),
		]) {
			const problems = checkFrontMatter(bad, skill(bad, "x"));
			expect(problems.some((p) => p.includes("lowercase letters"))).toBe(true);
		}
	});

	test("refuses a missing or too long description", () => {
		expect(checkFrontMatter("s", "---\nname: s\n---\n")).toContain(
			"description is missing or empty"
		);
		expect(checkFrontMatter("s", skill("s", "x".repeat(1025)))).toContain(
			"description is 1025 characters (at most 1024)"
		);
		expect(checkFrontMatter("s", skill("s", "x".repeat(1024)))).toEqual([]);
	});

	test("reads quoted values and refuses keys outside the spec", () => {
		const text = "---\nname: \"s\"\ndescription: 'Quoted.'\nversion: 1\n---\n";
		expect(checkFrontMatter("s", text)).toEqual([
			'front matter key "version" is not in the Agent Skills spec',
		]);
	});

	test("refuses a value spread over lines but allows metadata maps", () => {
		const folded = "---\nname: s\ndescription: >\n  long text\n---\n";
		expect(
			checkFrontMatter("s", folded).some((p) => p.includes("spans lines"))
		).toBe(true);
		const meta = "---\nname: s\ndescription: x\nmetadata:\n  author: a\n---\n";
		expect(checkFrontMatter("s", meta)).toEqual([]);
	});
});

describe("namesUsed", () => {
	test("collects tools, codes, variables, commands and permissions from code only", () => {
		const text = [
			"Call `list_servers`, then `wake_server`. Plain list_files in prose is ignored.",
			"Answer `eula_required`. Permission `billing.purchase`, file `config.json`.",
			"```bash",
			"ALCHEMY_API_KEY=x alchemy-sdk servers --json",
			"```",
			"Set `ALCHEMY_MCP_ACTIONS` and run `alchemy-sdk wake <server>`.",
		].join("\n");
		const used = namesUsed(text);
		expect([...used.code].sort()).toEqual([
			"eula_required",
			"list_servers",
			"wake_server",
		]);
		expect([...used.env].sort()).toEqual([
			"ALCHEMY_API_KEY",
			"ALCHEMY_MCP_ACTIONS",
		]);
		expect([...used.cli].sort()).toEqual(["servers", "wake"]);
		expect([...used.permission]).toEqual(["billing.purchase"]);
	});
});

describe("parseToolNames", () => {
	test("reads entries and skips comments", () => {
		const { names, problems } = parseToolNames(
			"# comment\n\ntool list_servers eng/sdk@7d41534\ncode quote_expired pending:packages/shared/src/purchases.ts\n"
		);
		expect(problems).toEqual([]);
		expect(names.map((n) => `${n.kind} ${n.name} ${n.line}`)).toEqual([
			"tool list_servers 3",
			"code quote_expired 4",
		]);
	});

	test("refuses bad lines, unknown kinds and sources, and duplicates", () => {
		const { problems } = parseToolNames(
			"tool a_b\nwidget a_b main\ntool a_b nowhere\ntool c_d main\ntool c_d main\n"
		);
		expect(problems).toHaveLength(4);
		expect(problems[0]).toContain("line 1");
		expect(problems[1]).toContain("line 2");
		expect(problems[2]).toContain('unknown source "nowhere"');
		expect(problems[3]).toContain("tool c_d is listed twice");
	});
});

describe("checkSkill", () => {
	const { names } = parseToolNames(
		"tool list_servers main\nenv ALCHEMY_API_KEY main\ncli servers main\n"
	);

	test("passes when every name is listed", () => {
		const text = skill(
			"s",
			"x",
			"Use `list_servers` or `alchemy-sdk servers` with `ALCHEMY_API_KEY`.\n"
		);
		expect(checkSkill("s", text, names)).toEqual([]);
	});

	test("names an invented tool, variable or command", () => {
		const text = skill(
			"s",
			"x",
			"Use `delete_everything`, `ALCHEMY_SECRET` and `alchemy-sdk nuke`.\n"
		);
		expect(checkSkill("s", text, names)).toEqual([
			'skills/s: tool or code "delete_everything" is not in skills/tool-names.txt',
			'skills/s: variable "ALCHEMY_SECRET" is not in skills/tool-names.txt',
			'skills/s: alchemy-sdk command "nuke" is not in skills/tool-names.txt',
		]);
	});

	test("refuses trial wording and em dashes", () => {
		const problems = checkSkill(
			"s",
			skill("s", "x", "Start a free trial — now.\n"),
			names
		);
		expect(problems).toContain("skills/s: has an em dash");
		expect(problems).toContain(
			"skills/s: mentions a trial or free tier (there is none)"
		);
	});
});

describe("nameInSource", () => {
	test("finds quoted tool names and the generated power tools", () => {
		expect(nameInSource("tool", "get_plans", 'name: "get_plans"')).toBe(true);
		expect(nameInSource("tool", "get_plan", 'name: "get_plans"')).toBe(false);
		// Source text of the MCP server, which builds these names in a template.
		const power = `for (const method of ["start", "stop"]) { name: \`\${method}_server\` }`;
		expect(nameInSource("tool", "stop_server", power)).toBe(true);
		expect(nameInSource("tool", "restart_server", power)).toBe(false);
	});

	test("finds CLI commands in the help text", () => {
		const help =
			"Commands:\n  servers               list\n  stop | kill <server>  stop it\n";
		expect(nameInSource("cli", "servers", help)).toBe(true);
		expect(nameInSource("cli", "kill", help)).toBe(true);
		expect(nameInSource("cli", "delete", help)).toBe(false);
	});
});

describe("checkListAgainstSource", () => {
	test("leaves names from code that is not in the tree for later", () => {
		const root = tempRoot();
		const { names } = parseToolNames(
			"tool plan_game_server pending:packages/mcp/src/generated\ntool get_plans eng/sdk@7d41534\n"
		);
		const result = checkListAgainstSource(names, root);
		expect(result.problems).toEqual([]);
		expect([...result.notYetCheckable.keys()].sort()).toEqual([
			"eng/sdk@7d41534",
			"pending:packages/mcp/src/generated",
		]);
	});

	test("fails a listed name that the merged code does not have", () => {
		const root = tempRoot();
		put(
			root,
			"packages/mcp/src/generated/tools.ts",
			'export const t = ["plan_game_server"];\n'
		);
		put(
			root,
			"packages/shared/src/codes.ts",
			'export const c = "eula_required";\n'
		);
		const { names } = parseToolNames(
			[
				"tool plan_game_server pending:packages/mcp/src/generated",
				"tool wait_for_server pending:packages/mcp/src/generated",
				"code eula_required main",
				"code made_up main",
			].join("\n")
		);
		const result = checkListAgainstSource(names, root);
		expect(result.notYetCheckable.size).toBe(0);
		expect(result.problems).toEqual([
			"tool-names.txt line 2: tool wait_for_server is not in the source (pending:packages/mcp/src/generated)",
			"tool-names.txt line 4: code made_up is not in the source (main)",
		]);
	});
});
