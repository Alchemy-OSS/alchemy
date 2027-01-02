// Follows the READMEs of the SDK, the MCP server and the skills in an empty folder,
// with the commands and the code that are in them.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const read = (path) => readFileSync(path, "utf8");
const sdk = read("packages/sdk/README.md");
const mcp = read("packages/mcp/README.md");
const skills = read("skills/README.md");

/** The code blocks of one language in one chapter. */
function blocks(text, chapter, language) {
	const start = text.indexOf(`\n## ${chapter}\n`);
	if (start < 0) {
		throw new Error(`No chapter ${chapter}`);
	}
	const end = text.indexOf("\n## ", start + 4);
	const part = text.slice(start, end < 0 ? undefined : end);
	return [
		...part.matchAll(new RegExp(`\`\`\`${language}\\n([\\s\\S]*?)\`\`\``, "g")),
	].map((match) => match[1]);
}
function run(folder, commands, env = {}) {
	console.log(`\n$ ${commands.trim().replaceAll("\n", "\n$ ")}`);
	const answer = execFileSync("bash", ["-eo", "pipefail", "-c", commands], {
		cwd: folder,
		encoding: "utf8",
		env: { ...process.env, ...env },
		stdio: ["ignore", "pipe", "inherit"],
	});
	console.log(answer);
	return answer;
}
function same(what, got, wanted) {
	if (got.trim() !== wanted.trim()) {
		throw new Error(`${what}\n--- got\n${got}\n--- README\n${wanted}`);
	}
	console.log(`OK: ${what}`);
}

// The SDK
const one = mkdtempSync(join(tmpdir(), "sdk-"));
run(one, blocks(sdk, "Install", "bash").join(""));
const project = join(one, "my-servers");
writeFileSync(
	join(project, "status.mjs"),
	blocks(sdk, "First example", "js")[0]
);
const [answer] = blocks(sdk, "First example", "text");
same("the first example with Node", run(project, "node status.mjs"), answer);
same("the first example with Bun", run(project, "bun status.mjs"), answer);
run(project, "bun run alchemy-sdk --help");

// The MCP server
const two = mkdtempSync(join(tmpdir(), "mcp-"));
const [build, check] = blocks(mcp, "Install", "bash");
run(two, build);
same(
	"the version",
	run(join(two, "alchemy-mcp"), check),
	JSON.parse(read("packages/mcp/package.json")).version
);
const settings = JSON.parse(blocks(mcp, "Set it up", "json")[0]).mcpServers
	.alchemy;
writeFileSync(
	join(two, "alchemy-mcp", "list.mjs"),
	`import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
const client = new Client({ name: "readme", version: "1.0.0" });
await client.connect(new StdioClientTransport({ command: ${JSON.stringify(settings.command)}, args: ["dist/index.mjs"], env: { ...process.env, ...${JSON.stringify(settings.env)} } }));
const { tools } = await client.listTools();
console.log(tools.map((tool) => tool.name).join(" "));
await client.close();
`
);
if (!run(join(two, "alchemy-mcp"), "node list.mjs").includes("list_servers")) {
	throw new Error("The MCP server did not list its tools");
}

// The skills
const three = mkdtempSync(join(tmpdir(), "skills-"));
run(three, "npx -y skills add Alchemy-OSS/alchemy-skills --list");
for (const command of blocks(skills, "Install", "bash")) {
	run(three, `${command.trim().replace("npx skills", "npx -y skills")} --yes`);
}
run(three, "find . -name SKILL.md | sort");
