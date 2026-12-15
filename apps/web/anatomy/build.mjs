// Builds the isometric figures of the site.
//
//   bun anatomy/build.mjs                    writes src/assets/anatomy/*.svg and
//                                            src/components/anatomy/figures.generated.ts,
//                                            and mirrors both to apps/fumadocs
//   bun anatomy/build.mjs --preview=<dir>    also writes standalone pages to look at
//
// The drawings are static SVG made here, once. The site only moves a few
// named groups (see src/components/anatomy/*-live.ts).
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { figureSvg } from "./kit/iso-svg.mjs";
import { HEIGHT, projectionFor, WIDTH } from "./parts.mjs";
import * as backups from "./backups.mjs";
import * as deploy from "./deploy.mjs";
import * as sleep from "./sleep.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, "..", "src");
const FIGURES = [sleep, backups, deploy];
/** Files of src/components/anatomy that the docs get a copy of. */
const MIRRORED = [
	"anatomy.css",
	"backups-live.ts",
	"deploy-live.ts",
	"figures.generated.ts",
	"lives.ts",
	"runtime.ts",
	"sleep-live.ts",
];

const previewArg = process.argv.find((arg) => arg.startsWith("--preview="));
const previewDir = previewArg ? previewArg.slice("--preview=".length) : "";

// The figures share one scale, so a disk is the same size in each. A small
// figure may grow a little to fill its card, but never by more than a third.
const fits = FIGURES.map((figure) => projectionFor(figure.points).scale);
const shared = Math.min(...fits);
console.log("fit scales", fits.map((fit) => fit.toFixed(3)).join(" "));
const round = (value) => (typeof value === "number" ? Math.round(value * 1000) / 1000 : value);
const json = (value) => JSON.stringify(value, (_, item) => round(item));

mkdirSync(join(SRC, "assets", "anatomy"), { recursive: true });
const entries = [];
const built = [];
for (const figure of FIGURES) {
	const made = figure.build({ scale: Math.min(fits[FIGURES.indexOf(figure)], shared * 1.33) });
	const svg = figureSvg({ width: WIDTH, height: HEIGHT, label: made.label, body: made.body });
	writeFileSync(join(SRC, "assets", "anatomy", `${made.id}.svg`), svg);
	entries.push(
		`\t${made.id}: {\n\t\twidth: ${WIDTH},\n\t\theight: ${HEIGHT},\n\t\tlabel: ${JSON.stringify(made.label)},\n\t\tdata: ${json(made.data)},\n\t},`
	);
	built.push({ ...made, svg });
	const solids = (svg.match(/class="iso-solid/g) ?? []).length;
	const paths = (svg.match(/<path/g) ?? []).length;
	console.log(`${made.id}: ${solids} solids, ${paths} paths, ${(svg.length / 1024).toFixed(0)} KB`);
}

writeFileSync(
	join(SRC, "components", "anatomy", "figures.generated.ts"),
	`// Written by apps/web/anatomy/build.mjs. Do not edit by hand.\nimport type { Figure, FigureData } from "./lives";\n\nexport const FIGURES: { [Id in keyof FigureData]: Figure<FigureData[Id]> } = {\n${entries.join("\n")}\n};\n`
);

// The docs (apps/fumadocs) show the same figures. They cannot import from this
// app, so the drawings and the code that moves them are mirrored there.
const DOCS_SRC = join(HERE, "..", "..", "fumadocs", "src");
if (existsSync(DOCS_SRC)) {
	const from = join(SRC, "components", "anatomy");
	const to = join(DOCS_SRC, "components", "anatomy");
	mkdirSync(to, { recursive: true });
	cpSync(join(SRC, "assets", "anatomy"), join(DOCS_SRC, "assets", "anatomy"), { recursive: true });
	for (const file of MIRRORED) {
		copyFileSync(join(from, file), join(to, file));
	}
	console.log("mirrored to", to);
}

if (previewDir) {
	mkdirSync(previewDir, { recursive: true });
	const bundle = await Bun.build({ entrypoints: [join(HERE, "preview-entry.ts")], target: "browser", minify: false });
	if (!bundle.success) {
		console.error(bundle.logs.join("\n"));
		process.exit(1);
	}
	const script = await bundle.outputs[0].text();
	const css = readFileSync(join(SRC, "components", "anatomy", "anatomy.css"), "utf8");
	const themes = {
		dark: "--background:#000;--card:#0a0a0a;--border:#1f1f1f;--success:oklch(0.72 0.17 150)",
		light: "--background:#fff;--card:#fafafa;--border:#ebebeb;--success:oklch(0.6 0.17 150)",
	};
	for (const made of built) {
		for (const [theme, vars] of Object.entries(themes)) {
			const page = `<!doctype html><html class="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${made.id}</title><style>:root{${vars}}body{margin:0;background:var(--background);padding:24px}.frame{max-width:920px;margin:0 auto;border:1px solid var(--border);border-radius:18px;background:var(--card);overflow:hidden}@media(max-width:560px){body{padding:12px}}${css}</style></head><body><div class="frame"><div class="anatomy">${made.svg}</div></div><script>window.__FIGURE__=${JSON.stringify({ id: made.id, data: made.data })};</script><script type="module">${script.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
			writeFileSync(join(previewDir, `${made.id}-${theme}.html`), page);
		}
	}
	console.log("previews in", previewDir);
}
