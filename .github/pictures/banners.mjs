// The banners of alchemy-sdk, alchemy-mcp and alchemy-skills, in the look of the banner of this
// repository: the mark and the name, one line, and a window on a colour stage with the slimes.
// What is in the windows comes from the READMEs and the tool lists of this repository.
//   node banners.mjs <repository> <folder>
// The name and the line of each banner are in BANNERS below.
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: readme-pictures.yml installs it for the run
import { chromium } from "playwright-core";

const [root, out] = process.argv.slice(2);
const read = (path) => readFileSync(join(root, path), "utf8");
mkdirSync(out, { recursive: true });

const BODY =
	"M6 46C6 28 18 18 32 18C46 18 58 28 58 46C58 53 53 57 46 57H18C11 57 6 53 6 46Z";
const MARK = `${BODY}M21 37.25A3.25 3.25 0 0 1 27.5 37.25V41.75A3.25 3.25 0 0 1 21 41.75ZM36.5 37.25A3.25 3.25 0 0 1 43 37.25V41.75A3.25 3.25 0 0 1 36.5 41.75ZM52.5 8.5A5.5 5.5 0 1 1 41.5 8.5A5.5 5.5 0 1 1 52.5 8.5Z`;
const INK = "#17171a";
const C = {
	blue: "oklch(0.82 0.13 218)",
	coral: "oklch(0.74 0.18 22)",
	green: "oklch(0.88 0.2 132)",
	purple: "oklch(0.72 0.17 292)",
	stage: "oklch(0.87 0.19 138)",
	yellow: "oklch(0.88 0.17 90)",
};
const DARK = {
	bar: "#1b1b1e",
	bg: "#0b0b0c",
	code: [
		"oklch(0.78 0.15 292)",
		"oklch(0.86 0.18 138)",
		"oklch(0.82 0.13 218)",
	],
	disc: "#18181b",
	dots: "#38383d",
	ink: "#fafafa",
	mute: "#7c7c84",
	page: "#101012",
	pill: "#2a2a2e",
	pillInk: "#a1a1aa",
	soft: "#b6b6bf",
	text: (h) => `oklch(0.93 0.05 ${h})`,
	tint: (h, c = 0.06) => `oklch(0.3 ${c} ${h})`,
};
const LIGHT = {
	bar: "#f2f1ee",
	bg: "#f7f6f3",
	code: ["oklch(0.52 0.22 292)", "oklch(0.5 0.15 145)", "oklch(0.52 0.15 245)"],
	disc: "#ecebe6",
	dots: "#d8d6d0",
	ink: "#111113",
	mute: "#8b8b92",
	page: "#fff",
	pill: "#e5e3de",
	pillInk: "#5b5b63",
	soft: "#4b4b53",
	text: (h) => `oklch(0.33 0.09 ${h})`,
	tint: (h, c = 0.07) => `oklch(0.93 ${c} ${h})`,
};
/** The file, whether it is dark, and its scale. */
const PICTURES = [
	["banner", false, 2],
	["banner-dark", true, 2],
	["social", false, 1],
];

/** A slime: the body of the mark with a face. `extra` is what it wears. */
function slime({ fill, asleep = false, bubble = true, look = 0, extra = "" }) {
	const eye = (x) =>
		`<rect x="${x + look}" y="34.5" width="6.5" height="10" rx="3.25" fill="${INK}"/><circle cx="${x + 4.6 + look}" cy="37.2" r="1.25" fill="#fff"/>`;
	const face = asleep
		? `<path d="M21 40.2q3.25 -3.4 6.5 0M36.5 40.2q3.25 -3.4 6.5 0" fill="none" stroke="${INK}" stroke-width="2.3" stroke-linecap="round"/><ellipse cx="32" cy="47.6" rx="1.7" ry="1.4" fill="${INK}"/>`
		: `${eye(21)}${eye(36.5)}<path d="M28.6 46.4q3.4 3.6 6.8 0" fill="none" stroke="${INK}" stroke-width="2.1" stroke-linecap="round"/>`;
	return `<svg viewBox="4 1 56 58">
		${bubble ? `<circle cx="47" cy="8.5" r="5.5" fill="${fill}"/><circle cx="45.2" cy="6.8" r="1.5" fill="#fff" opacity=".7"/>` : ""}
		<path d="${BODY}" fill="${fill}"/>
		<ellipse cx="17.5" cy="29.5" rx="5.2" ry="2.8" transform="rotate(-38 17.5 29.5)" fill="#fff" opacity=".55"/>
		<ellipse cx="16.8" cy="47.2" rx="3.4" ry="2.1" fill="#ff6f9c" opacity=".75"/><ellipse cx="47.2" cy="47.2" rx="3.4" ry="2.1" fill="#ff6f9c" opacity=".75"/>
		${face}${extra}
	</svg>`;
}
const at = (left, top, width, inside) =>
	`<div class="r ch" style="left:${left}px;top:${top}px;width:${width}px">${inside}</div>`;
const dot = (left, top, size, fill) =>
	`<div class="r" style="left:${left}px;top:${top}px;width:${size}px;height:${size}px;border-radius:50%;background:${fill}"></div>`;
const zzz = (left, top) =>
	`<div class="r z" style="left:${left}px;top:${top + 28}px;font-size:30px">z</div><div class="r z" style="left:${left + 24}px;top:${top}px;font-size:21px">z</div>`;
const headset = `<path d="M9 39C9 17 55 17 55 39" fill="none" style="stroke:var(--gear)" stroke-width="4" stroke-linecap="round"/><rect x="4.5" y="35" width="8" height="13" rx="4" style="fill:var(--gear)"/><rect x="51.5" y="35" width="8" height="13" rx="4" style="fill:var(--gear)"/>`;
const cap = `<path d="M17 19.5V26c0 5 30 5 30 0v-6.500Z" fill="${INK}"/><path d="M32 6.500 58 16.500 32 26.500 6 16.500Z" style="fill:var(--cap)"/><path d="M52 18.500V29" stroke="${C.yellow}" stroke-width="2.400" stroke-linecap="round"/><circle cx="52" cy="31" r="2.600" fill="${C.yellow}"/>`;

const escaped = (text) =>
	text.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`);
/** Text of a README without its Markdown. */
const plain = (text) =>
	text
		.replace(/[`*]/g, "")
		.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
		.trim();
const sentence = (name) => {
	const words = name.replaceAll(/[-_]/g, " ");
	return words[0].toUpperCase() + words.slice(1);
};

// ---- What is in the windows ----

const WAKE = /\n(\/\/ Wake a sleeping server[\s\S]*?)```/;
const WORDS = /("[^"]*")|\b(await)\b|\.(wake|waitFor|command)\b/g;
const SKILL = /\| \[alchemy-([a-z-]+)\]\([^)]*\) \| (.*?) \|/g;

function color(_all, text, word, call) {
	if (text) {
		return `<em>${text}</em>`;
	}
	return word ? `<b>${word}</b>` : `.<u>${call}</u>`;
}

/** The lines of the SDK's README that wake a server. */
function code() {
	const [, block] = read("packages/sdk/README.md").match(WAKE);
	const colored = escaped(block.trim())
		.split("\n")
		.map((line) =>
			line.startsWith("//") ? `<i>${line}</i>` : line.replace(WORDS, color)
		);
	return `<div class="code">${colored.map((line) => `<p>${line}</p>`).join("")}</div>`;
}

/** Tools an assistant gets, by the names they have in the source. */
const LOOK = [
	"list_servers",
	"get_console",
	"list_players",
	"get_metrics",
	"list_crashes",
	"search_files",
	"read_file",
	"list_backups",
	"list_worlds",
	"search_mods",
	"get_activity",
	"list_schedules",
];
const ACT = [
	"wake_server",
	"sleep_server",
	"create_server",
	"create_backup",
	"install_mod",
	"restore_backup",
	"change_version",
	"write_file",
	"import_world",
	"create_schedule",
	"invite_member",
	"install_modpack",
];

function tools() {
	const source = ["read-tools.ts", "action-tools.ts", "generated/tools.ts"]
		.map((file) => read(`packages/mcp/src/${file}`))
		.join("\n");
	const gone = [...LOOK, ...ACT].filter(
		(name) => !source.includes(`name: "${name}"`)
	);
	if (gone.length > 0) {
		throw new Error(`These tools are gone: ${gone.join(", ")}`);
	}
	const list = (title, all, kind) =>
		`<section class="${kind}"><h2>${title}</h2><div>${all.map((name) => `<span>${sentence(name)}</span>`).join("")}</div></section>`;
	return `<div class="tools">${list("It can look", LOOK, "look")}${list("It can act, when you allow it", ACT, "act")}</div>`;
}
/** The table of the README of the skills. */
function skills() {
	const rows = [...read("skills/README.md").matchAll(SKILL)];
	if (rows.length !== 5) {
		throw new Error(`Found ${rows.length} skills`);
	}
	return `<div class="skills">${rows.map(([, name, text], i) => `<section class="c${i}"><h2>${sentence(name)}</h2><p>${escaped(plain(text))}</p></section>`).join("")}</div>`;
}

const BANNERS = {
	"alchemy-mcp": {
		inside: tools,
		line: ["Your AI looks after", "your game servers"],
		name: "Alchemy MCP",
		slimes:
			at(
				84,
				58,
				150,
				slime({ bubble: false, extra: headset, fill: C.blue, look: 1.2 })
			) +
			at(1050, 58, 150, slime({ fill: C.green, look: -1.2 })) +
			dot(1026, 60, 16, C.green) +
			dot(1004, 30, 10, C.green) +
			at(300, 205, 66, slime({ fill: C.yellow, look: 1.4 })),
		stage: [C.purple, C.coral, C.blue],
	},
	"alchemy-sdk": {
		inside: code,
		line: ["Run your game servers", "from code"],
		name: "Alchemy SDK",
		slimes:
			at(84, 62, 146, slime({ asleep: true, bubble: false, fill: C.purple })) +
			zzz(206, 18) +
			at(1050, 58, 150, slime({ fill: C.green, look: -1.2 })) +
			dot(1026, 60, 16, C.green) +
			dot(1004, 30, 10, C.green) +
			at(880, 205, 66, slime({ fill: C.coral, look: -1.4 })),
		stage: [C.blue, C.stage, C.purple],
	},
	"alchemy-skills": {
		inside: skills,
		line: ["Teach your AI agent", "to run game servers"],
		name: "Alchemy Skills",
		slimes:
			at(
				68,
				58,
				150,
				slime({ bubble: false, extra: cap, fill: C.purple, look: 1.2 })
			) +
			at(1064, 58, 150, slime({ fill: C.blue, look: -1.2 })) +
			dot(1042, 60, 14, C.blue) +
			dot(1024, 30, 9, C.blue) +
			at(900, 205, 66, slime({ fill: C.green, look: -1.4 })),
		stage: [C.yellow, C.coral, C.stage],
	},
};

function html(repo, { name, line, stage, inside, slimes }, dark) {
	const t = dark ? DARK : LIGHT;
	const hues = [292, 218, 138, 22, 85];
	return `<!doctype html><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@500;600;700;800&display=block" rel="stylesheet">
<style>
:root{--gear:${dark ? "#f4f4f5" : INK};--cap:${dark ? "#4a4a53" : "#26262b"}}
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:1280px;height:640px;overflow:hidden;background:${t.bg};font-family:Geist,sans-serif;color:${t.ink}}
.r{position:absolute}
.brand{left:0;right:0;top:46px;display:flex;justify-content:center;align-items:center;gap:20px}
.brand svg{height:74px;width:auto;margin-top:-6px}
.brand h1{font-size:92px;font-weight:700;letter-spacing:-.05em;line-height:1;white-space:nowrap}
.tag{left:0;right:0;top:156px;text-align:center;font-size:38px;font-weight:600;letter-spacing:-.035em}
.tag span{color:${t.mute}}
.stage{left:56px;right:56px;top:226px;height:460px;border-radius:44px 44px 0 0;background:${stage[0]};overflow:hidden}
.win{left:116px;width:1048px;top:262px;height:420px;border-radius:16px 16px 0 0;background:${t.page};overflow:hidden;box-shadow:0 24px 70px rgba(0,0,0,${dark ? ".55" : ".18"}),0 2px 6px rgba(0,0,0,.08)}
.bar{height:38px;background:${t.bar};display:flex;align-items:center;padding:0 16px;gap:7px}
.bar i{width:10px;height:10px;border-radius:50%;background:${t.dots}}
.url{margin:0 auto;transform:translateX(-24px);height:24px;padding:0 14px;border-radius:12px;background:${t.pill};display:flex;align-items:center;gap:7px;font-size:13px;font-weight:500;color:${t.pillInk}}
.url svg{height:12px;width:auto}
.z{font-weight:800;color:${t.mute}}
.ch svg{width:100%;height:auto;display:block;overflow:visible}
.code{padding:44px 52px;font-size:28px;font-weight:600;letter-spacing:-.02em;line-height:2.1;white-space:nowrap}
.code i{font-style:normal;font-weight:500;color:${t.mute}}
.code b{font-weight:600;color:${t.code[0]}} .code em{font-style:normal;color:${t.code[1]}} .code u{text-decoration:none;color:${t.code[2]}}
.tools{display:flex;gap:16px;padding:18px;height:382px}
.tools section{flex:1;border-radius:18px;padding:22px 24px 0;overflow:hidden}
.tools h2{font-size:27px;font-weight:700;letter-spacing:-.035em;margin-bottom:16px}
.tools div{display:flex;flex-wrap:wrap;gap:9px}
.tools span{font-size:20px;font-weight:600;letter-spacing:-.02em;padding:8px 15px;border-radius:99px;background:${t.page};white-space:nowrap}
.look{background:${t.tint(218)};color:${t.text(218)}} .act{background:${t.tint(22)};color:${t.text(22)}}
.skills{display:grid;grid-template-columns:repeat(6,1fr);gap:14px;padding:18px}
.skills section{grid-column:span 2;border-radius:18px;padding:20px 22px;height:154px}
.skills section:nth-child(n+4){grid-column:span 3}
.skills h2{font-size:28px;font-weight:700;letter-spacing:-.04em;margin-bottom:7px}
.skills p{font-size:19px;line-height:1.28;font-weight:500;letter-spacing:-.02em;text-wrap:pretty}
${hues.map((h, i) => `.c${i}{background:${t.tint(h, dark ? 0.07 : 0.08)};color:${t.text(h)}}`).join("")}
</style>
<div class="r" style="left:58px;top:34px;width:200px;height:200px;border-radius:50%;background:${t.disc}"></div>
<div class="r" style="left:1032px;top:22px;width:192px;height:192px;border-radius:50%;background:${t.disc}"></div>
<div class="r brand"><svg viewBox="4 1 56 58"><path fill-rule="evenodd" fill="${t.ink}" d="${MARK}"/></svg><h1>${name}</h1></div>
<div class="r tag">${line[0]} <span>${line[1]}</span></div>
<div class="r stage">
	<div class="r" style="right:-300px;top:-520px;width:1000px;height:900px;border-radius:50%;background:${stage[1]}"></div>
	<div class="r" style="left:-170px;top:150px;width:520px;height:520px;border-radius:50%;background:${stage[2]}"></div>
</div>
<div class="r win"><div class="bar"><i></i><i></i><i></i><div class="url"><svg viewBox="4 1 56 58"><path fill-rule="evenodd" fill="${t.pillInk}" d="${MARK}"/></svg>github.com/Alchemy-OSS/${repo}</div></div>${inside()}</div>
${slimes}`;
}

const browser = await chromium.launch({ channel: "chrome" });
await Promise.all(
	Object.entries(BANNERS).flatMap(([repo, banner]) =>
		PICTURES.map(async ([file, dark, scale]) => {
			const page = await browser.newPage({
				deviceScaleFactor: scale,
				viewport: { height: 640, width: 1280 },
			});
			await page.setContent(html(repo, banner, dark), {
				waitUntil: "networkidle",
			});
			await page.evaluate(() => document.fonts.ready);
			await page.screenshot({ path: join(out, `${repo}-${file}.png`) });
			await page.close();
		})
	)
);
await browser.close();
