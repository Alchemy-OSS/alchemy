/**
 * Draws the diagrams of the docs ahead of time, so pages ship no diagram
 * library:
 *
 * - every `<Mermaid chart={`…`} />` and every fenced ```mermaid block in
 *   `content/docs` becomes an inline SVG in
 *   `src/diagrams/diagrams.generated.ts`, in the colours of the site theme;
 * - every Excalidraw sketch in `src/diagrams/excalidraw` becomes
 *   `public/diagrams/<name>.svg`. A sketch starts as `<name>.skeleton.json`
 *   (boxes, arrows and text in Excalidraw's "skeleton" form); a run turns it
 *   into `<name>.excalidraw`, which opens in excalidraw.com. Whichever of the
 *   two was edited last is the source.
 *
 * Mermaid and Excalidraw need a real browser to lay text out, so this script
 * serves one page that does the drawing and posts the results back:
 *
 *     bun scripts/render-diagrams.ts          # then open the printed address
 *
 * The page loads Mermaid and Excalidraw from a CDN (jsDelivr, esm.sh), so
 * neither is a dependency of the docs. The script stops after one run; pass
 * `--keep` to keep it up and redraw on every reload.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join, relative } from "node:path";

import { chartKey, chartsInSource, normalizeChart } from "../src/diagrams/key";

const ROOT = join(import.meta.dir, "..");
const CONTENT = join(ROOT, "content", "docs");
const SKETCH_DIR = join(ROOT, "src", "diagrams", "excalidraw");
const SKETCH_OUT = join(ROOT, "public", "diagrams");
const GENERATED = join(ROOT, "src", "diagrams", "diagrams.generated.ts");
const PORT = Number(process.env.DIAGRAMS_PORT ?? 4010);
const KEEP = process.argv.includes("--keep");

const MERMAID_URL =
  "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs";
const EXCALIDRAW_URL = "https://esm.sh/@excalidraw/excalidraw@0.18.0";
const EXCALIDRAW_ASSETS =
  "https://esm.sh/@excalidraw/excalidraw@0.18.0/dist/prod/";

/**
 * Mermaid is given placeholder colours that appear nowhere else; afterwards
 * each is replaced by a CSS variable of the docs (`--dg-*` in global.css), so
 * one drawing follows light and dark.
 */
const INKS = {
  "#0a0001": "var(--dg-surface)",
  "#0a0002": "var(--dg-fill)",
  "#0a0003": "var(--dg-text)",
  "#0a0004": "var(--dg-border)",
  "#0a0005": "var(--dg-line)",
  "#0a0006": "var(--dg-fill-2)",
  "#0a0007": "var(--dg-muted)",
  "#0a0008": "var(--dg-accent)",
} as const;

const [SURFACE, FILL, TEXT, BORDER, LINE, FILL_2, MUTED, ACCENT] = Object.keys(
  INKS,
) as [string, string, string, string, string, string, string, string];

const THEME_VARIABLES = {
  activationBkgColor: FILL_2,
  activationBorderColor: BORDER,
  actorBkg: FILL,
  actorBorder: BORDER,
  actorLineColor: BORDER,
  actorTextColor: TEXT,
  altBackground: FILL_2,
  background: SURFACE,
  clusterBkg: FILL_2,
  clusterBorder: BORDER,
  compositeBackground: SURFACE,
  compositeBorder: BORDER,
  compositeTitleBackground: FILL_2,
  defaultLinkColor: LINE,
  edgeLabelBackground: SURFACE,
  errorBkgColor: FILL_2,
  errorTextColor: TEXT,
  innerEndBackground: SURFACE,
  labelBackgroundColor: SURFACE,
  labelBoxBkgColor: FILL,
  labelBoxBorderColor: BORDER,
  labelColor: TEXT,
  labelTextColor: TEXT,
  lineColor: LINE,
  loopTextColor: MUTED,
  mainBkg: FILL,
  nodeBkg: FILL,
  nodeBorder: BORDER,
  nodeTextColor: TEXT,
  noteBkgColor: FILL_2,
  noteBorderColor: BORDER,
  noteTextColor: MUTED,
  primaryBorderColor: BORDER,
  primaryColor: FILL,
  primaryTextColor: TEXT,
  secondaryBorderColor: BORDER,
  secondaryColor: FILL_2,
  secondaryTextColor: TEXT,
  sequenceNumberColor: SURFACE,
  signalColor: LINE,
  signalTextColor: TEXT,
  specialStateColor: ACCENT,
  stateBkg: FILL,
  stateBorder: BORDER,
  stateLabelColor: TEXT,
  tertiaryBorderColor: BORDER,
  tertiaryColor: FILL_2,
  tertiaryTextColor: TEXT,
  textColor: TEXT,
  titleColor: MUTED,
  transitionColor: LINE,
  transitionLabelColor: TEXT,
};

/** Layout and type shared by every chart. */
const MERMAID_CONFIG = {
  flowchart: {
    curve: "basis",
    htmlLabels: false,
    nodeSpacing: 44,
    padding: 16,
    rankSpacing: 56,
    useMaxWidth: true,
  },
  fontFamily: '"Geist", "Geist Fallback", ui-sans-serif, system-ui, sans-serif',
  fontSize: 16,
  htmlLabels: false,
  securityLevel: "strict",
  sequence: {
    actorMargin: 56,
    boxMargin: 8,
    messageMargin: 38,
    mirrorActors: false,
    useMaxWidth: true,
  },
  startOnLoad: false,
  state: { useMaxWidth: true },
  theme: "base",
  themeCSS: `
    .node rect, .node polygon, .node path, .node circle, .cluster rect, rect.actor, .note, g.stateGroup rect, .statediagram-state rect.basic { stroke-width: 1px; }
    .node rect, .cluster rect, rect.actor, .statediagram-state rect.basic, .note { rx: 10px; ry: 10px; }
    .edgePath .path, .flowchart-link, .transition, .messageLine0, .messageLine1 { stroke-width: 1.25px; }
    .cluster-label text, .cluster text, .cluster span { font-size: 13px; }
    .edgeLabel text, .messageText, .noteText, .transition-label text { font-size: 14px; }
  `,
  themeVariables: THEME_VARIABLES,
};

const VIEW_BOX_WIDTH = /viewBox="[\d.-]+ [\d.-]+ ([\d.]+)/;
/**
 * A page column is about 825 px, and global.css never shrinks a chart below
 * 72% of its drawn width: a wider chart scrolls sideways on a desktop.
 */
const MAX_WIDTH = 1140;

const COLOUR = /#[0-9a-f]{6}\b|#[0-9a-f]{3}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/gi;

interface ChartJob {
  chart: string;
  file: string;
  key: string;
}

interface SketchJob {
  name: string;
  scene?: unknown;
  skeleton?: unknown;
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return walk(path);
    }
    return entry.name.endsWith(".mdx") ? [path] : [];
  });
}

function findCharts(): ChartJob[] {
  const jobs = new Map<string, ChartJob>();
  for (const file of walk(CONTENT)) {
    const source = readFileSync(file, "utf8");
    for (const found of chartsInSource(source)) {
      const chart = normalizeChart(found);
      const key = chartKey(chart);
      jobs.set(key, {
        chart,
        file: relative(ROOT, file).replaceAll("\\", "/"),
        key,
      });
    }
  }
  return [...jobs.values()];
}

function findSketches(): SketchJob[] {
  if (!existsSync(SKETCH_DIR)) {
    return [];
  }
  const files = readdirSync(SKETCH_DIR);
  const names = new Set(
    files
      .filter(
        (file) =>
          file.endsWith(".excalidraw") || file.endsWith(".skeleton.json"),
      )
      .map((file) =>
        basename(file)
          .replace(/\.excalidraw$/, "")
          .replace(/\.skeleton\.json$/, ""),
      ),
  );
  return [...names].sort().map((name) => {
    const scene = join(SKETCH_DIR, `${name}.excalidraw`);
    const skeleton = join(SKETCH_DIR, `${name}.skeleton.json`);
    // Whichever was edited last is the source: a skeleton that is newer than
    // its scene is converted again and replaces it.
    const fromSkeleton =
      existsSync(skeleton) &&
      (!existsSync(scene) ||
        statSync(skeleton).mtimeMs > statSync(scene).mtimeMs);
    return fromSkeleton
      ? { name, skeleton: JSON.parse(readFileSync(skeleton, "utf8")) }
      : { name, scene: JSON.parse(readFileSync(scene, "utf8")) };
  });
}

/** Placeholder colours to theme variables; reports any colour left over. */
function themed(svg: string): { leftovers: string[]; svg: string } {
  let out = svg;
  for (const [ink, variable] of Object.entries(INKS)) {
    out = out.replaceAll(new RegExp(ink, "gi"), variable);
    // Mermaid also writes some of them as rgb(), or half transparent.
    const [r, g, b] = [1, 3, 5].map((at) =>
      Number.parseInt(ink.slice(at, at + 2), 16),
    );
    out = out
      .replaceAll(
        new RegExp(`rgb\\(\\s*${r},?\\s*${g},?\\s*${b}\\s*\\)`, "gi"),
        variable,
      )
      .replaceAll(
        new RegExp(`rgba\\(\\s*${r},\\s*${g},\\s*${b},\\s*0?\\.5\\s*\\)`, "gi"),
        `color-mix(in oklch, ${variable} 80%, transparent)`,
      );
  }
  const leftovers = [...new Set(out.match(COLOUR) ?? [])];
  return { leftovers, svg: out };
}

interface Result {
  errors: string[];
  mermaid: { key: string; svg: string }[];
  sketches: {
    height: number;
    name: string;
    scene?: unknown;
    svg: string;
    width: number;
  }[];
}

function save(result: Result, charts: ChartJob[]): void {
  const byKey = new Map(charts.map((job) => [job.key, job]));
  const mermaid: string[] = [];
  for (const { key, svg } of result.mermaid) {
    const { leftovers, svg: drawing } = themed(svg);
    const job = byKey.get(key);
    mermaid.push(
      `  // ${job?.file ?? "?"}\n  ${JSON.stringify(key)}: ${JSON.stringify(drawing)},`,
    );
    const width = Math.round(Number(VIEW_BOX_WIDTH.exec(drawing)?.[1] ?? 0));
    console.log(
      `[diagrams] chart ${key} (${job?.file}): ${width} px wide${
        width > MAX_WIDTH ? " (too wide: it will scroll sideways)" : ""
      }, ${(drawing.length / 1024).toFixed(1)} KB${
        leftovers.length > 0 ? `, unthemed colours: ${leftovers.join(" ")}` : ""
      }`,
    );
  }

  mkdirSync(SKETCH_OUT, { recursive: true });
  const sketches: string[] = [];
  for (const sketch of result.sketches) {
    writeFileSync(join(SKETCH_OUT, `${sketch.name}.svg`), sketch.svg);
    if (sketch.scene) {
      writeFileSync(
        join(SKETCH_DIR, `${sketch.name}.excalidraw`),
        `${JSON.stringify(sketch.scene, null, 2)}\n`,
      );
    }
    sketches.push(
      `  ${JSON.stringify(sketch.name)}: { height: ${Math.round(sketch.height)}, width: ${Math.round(sketch.width)} },`,
    );
    console.log(
      `[diagrams] sketch ${sketch.name}: ${Math.round(sketch.width)} x ${Math.round(sketch.height)}, ${(sketch.svg.length / 1024).toFixed(1)} KB${sketch.scene ? ", wrote .excalidraw" : ""}`,
    );
  }

  writeFileSync(
    GENERATED,
    `// Written by scripts/render-diagrams.ts. Do not edit by hand.

/** Rendered Mermaid charts, by the hash of their source (see key.ts). */
export const MERMAID: Record<string, string> = {
${mermaid.join("\n")}
};

/** Size of each Excalidraw sketch in public/diagrams, by name. */
export const SKETCHES: Record<string, { height: number; width: number }> = {
${sketches.join("\n")}
};
`,
  );
  for (const error of result.errors) {
    console.log(`[diagrams] FAILED ${error}`);
  }
  console.log(
    `[diagrams] ${result.mermaid.length}/${charts.length} charts, ${result.sketches.length} sketches, ${result.errors.length} errors`,
  );
}

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>drawing…</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&display=swap">
<style>
  body { margin: 24px; font: 15px/1.5 "Geist", system-ui, sans-serif; background: #fff; color: #111;
    --dg-surface: #fff; --dg-fill: #fafafa; --dg-fill-2: #f1f1f1; --dg-text: #171717; --dg-muted: #6b6b6b;
    --dg-border: #c9c9c9; --dg-line: #8a8a8a; --dg-accent: #171717; }
  #status { font-weight: 500; margin-bottom: 16px; white-space: pre-wrap; }
  .item { border: 1px solid #e5e5e5; border-radius: 12px; padding: 16px; margin: 0 0 16px; max-width: 900px; }
  .item small { color: #777; display: block; margin-bottom: 8px; }
</style>
</head>
<body>
<div id="status">Drawing…</div>
<div id="preview"></div>
<script type="module">
const status = document.getElementById("status");
const preview = document.getElementById("preview");
const INKS = ${JSON.stringify(INKS)};
const out = { errors: [], mermaid: [], sketches: [] };
// Mermaid ships the style rules of every shape with each chart. Keep only the
// rules that match something in this one: a chart shrinks to a fraction.
function lean(svgText) {
  const host = document.createElement("div");
  host.style.cssText = "position:absolute;left:-99999px;top:0";
  host.innerHTML = svgText;
  document.body.append(host);
  for (const style of host.querySelectorAll("style")) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(style.textContent);
    const kept = [];
    for (const rule of sheet.cssRules) {
      if (rule.type !== CSSRule.STYLE_RULE) {
        kept.push(rule.cssText);
        continue;
      }
      let used = true;
      try { used = host.querySelector(rule.selectorText) !== null; } catch {}
      if (used) kept.push(rule.cssText);
    }
    style.textContent = kept.join("");
  }
  // Sequence charts carry icon symbols (computer, database, clock) even when no participant uses them.
  const refs = [...host.querySelectorAll("use")].map((use) => use.getAttribute("href") ?? use.getAttribute("xlink:href"));
  for (const symbol of host.querySelectorAll("symbol[id]")) if (!refs.includes("#" + symbol.id)) symbol.remove();
  // Curved shapes come as paths with fourteen decimals; two are plenty. Minified paths run numbers
  // together (".258.001"), so a rounded number keeps a space from its neighbours ("12.26 0", not "12.260").
  const round = (number, at, whole) => {
    const out = String(Math.round(Number(number) * 100) / 100);
    return (/[\\d.]/.test(whole[at - 1] ?? "") && out[0] !== "-" ? " " : "") + out + (whole[at + number.length] === "." && !out.includes(".") ? " " : "");
  };
  for (const path of host.querySelectorAll("path[d]")) path.setAttribute("d", path.getAttribute("d").replace(/-?\\d*\\.\\d{3,}/g, round));
  const result = host.innerHTML;
  host.remove();
  return result;
}
function show(title, html) {
  const item = document.createElement("div");
  item.className = "item";
  // The same swap the script makes when it saves, for this preview.
  let themed = html;
  for (const [ink, variable] of Object.entries(INKS)) {
    const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(ink.slice(at, at + 2), 16));
    themed = themed
      .replaceAll(ink, variable)
      .replace(new RegExp("rgb[(] *" + r + ",? *" + g + ",? *" + b + " *[)]", "gi"), variable)
      .replace(new RegExp("rgba[(] *" + r + ", *" + g + ", *" + b + ", *0?[.]5 *[)]", "gi"), "color-mix(in oklch, " + variable + " 80%, transparent)");
  }
  item.innerHTML = "<small></small>" + themed;
  item.querySelector("small").textContent = title;
  preview.append(item);
}
try {
  const jobs = await (await fetch("/jobs")).json();
  await Promise.all([400, 500, 600].map((weight) => document.fonts.load(weight + ' 15px "Geist"')));
  await document.fonts.ready;

  if (jobs.mermaid.length > 0) {
    const { default: mermaid } = await import(${JSON.stringify(MERMAID_URL)});
    mermaid.initialize(${JSON.stringify(MERMAID_CONFIG)});
    for (const job of jobs.mermaid) {
      try {
        const rendered = await mermaid.render("m" + job.key, job.chart);
        const svg = lean(rendered.svg);
        out.mermaid.push({ key: job.key, svg });
        show(job.file + " · " + job.key, svg);
      } catch (error) {
        out.errors.push("chart in " + job.file + ": " + (error?.message ?? error));
      }
    }
  }

  if (jobs.sketches.length > 0) {
    window.EXCALIDRAW_ASSET_PATH = ${JSON.stringify(EXCALIDRAW_ASSETS)};
    const excalidraw = await import(${JSON.stringify(EXCALIDRAW_URL)});
    for (const job of jobs.sketches) {
      try {
        const elements = job.scene
          ? job.scene.elements
          : excalidraw.convertToExcalidrawElements(job.skeleton.elements, { regenerateIds: false });
        const files = job.scene?.files ?? null;
        const svg = await excalidraw.exportToSvg({
          appState: { exportBackground: false, exportEmbedScene: false, exportWithDarkMode: false },
          elements,
          exportPadding: 12,
          files,
        });
        const scene = job.scene
          ? undefined
          : { type: "excalidraw", version: 2, source: "alchemy-docs", elements, appState: { viewBackgroundColor: "#ffffff", gridSize: null }, files: {} };
        out.sketches.push({
          height: Number(svg.getAttribute("height")),
          name: job.name,
          scene,
          svg: svg.outerHTML,
          width: Number(svg.getAttribute("width")),
        });
        show(job.name + ".excalidraw", svg.outerHTML);
      } catch (error) {
        out.errors.push("sketch " + job.name + ": " + (error?.message ?? error));
      }
    }
  }
} catch (error) {
  out.errors.push("page: " + (error?.message ?? error));
}
const saved = await fetch("/result", { body: JSON.stringify(out), method: "POST" });
status.textContent = (saved.ok ? "Saved. " : "Could not save. ") + out.mermaid.length + " charts, " + out.sketches.length + " sketches." + (out.errors.length ? "\\nErrors:\\n" + out.errors.join("\\n") : "");
document.title = out.errors.length ? "done with errors" : "done";
</script>
</body>
</html>`;

const charts = findCharts();
const sketches = findSketches();
console.log(
  `[diagrams] ${charts.length} charts, ${sketches.length} sketches to draw`,
);

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: PORT,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/") {
      return new Response(PAGE, {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }
    if (pathname === "/jobs") {
      // Read again on every load, so `--keep` redraws edited charts.
      return Response.json({
        mermaid: findCharts(),
        sketches: findSketches(),
      });
    }
    if (pathname === "/result" && request.method === "POST") {
      save((await request.json()) as Result, findCharts());
      if (!KEEP) {
        setTimeout(() => {
          server.stop();
          process.exit(0);
        }, 200);
      }
      return new Response("ok");
    }
    return new Response("not found", { status: 404 });
  },
});

console.log(
  `[diagrams] open http://127.0.0.1:${PORT}/ in a browser to draw them`,
);
