/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { MERMAID, SKETCHES } from "./diagrams.generated";
import { chartKey, chartsInSource } from "./key";

/*
 * Every diagram a page uses is drawn and committed, and every drawing is
 * valid SVG path data, so no page ships a chart's source with a "run the
 * script" hint or makes the browser log "<path> attribute d" errors.
 * The fix for a failure here is `bun scripts/render-diagrams.ts`.
 */

const ROOT = join(import.meta.dir, "..", "..");
const CONTENT = join(ROOT, "content", "docs");

const SKETCH_NAME = /<Sketch\b[^>]*?\bname="([^"]+)"/g;
const PATH_DATA = /<path\b[^>]*?\sd="([^"]*)"/g;
const SYMBOL_ID = /<symbol\b[^>]*?\bid="([^"]+)"/g;

function pages(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return pages(path);
    }
    return entry.name.endsWith(".mdx") ? [path] : [];
  });
}

const SOURCES = pages(CONTENT).map((file) => ({
  file: relative(ROOT, file).replaceAll("\\", "/"),
  source: readFileSync(file, "utf8"),
}));

/** Numbers each path command takes per segment. */
const ARITY: Record<string, number> = {
  a: 7,
  c: 6,
  h: 1,
  l: 2,
  m: 2,
  q: 4,
  s: 4,
  t: 2,
  v: 1,
  z: 0,
};

const SEPARATOR = /[\s,]*/y;
const COMMAND = /[MmLlHhVvCcSsQqTtAaZz]/y;
const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;
const FLAG = /[01]/y;

function take(pattern: RegExp, data: string, at: number): string | null {
  pattern.lastIndex = at;
  return pattern.exec(data)?.[0] ?? null;
}

/**
 * Where SVG path data stops parsing, as a browser reads it (SVG 2 path
 * grammar), or null when it is whole.
 */
function pathError(data: string): string | null {
  let at = take(SEPARATOR, data, 0)?.length ?? 0;
  let first = true;
  while (at < data.length) {
    const command = take(COMMAND, data, at);
    if (!command || (first && command.toLowerCase() !== "m")) {
      return `expected a command at ${at}: "${data.slice(at, at + 24)}"`;
    }
    first = false;
    at += command.length;
    const arity = ARITY[command.toLowerCase()] ?? 0;
    let segments = 0;
    while (arity > 0) {
      at += take(SEPARATOR, data, at)?.length ?? 0;
      let read = 0;
      for (; read < arity; read += 1) {
        // An arc's large-arc and sweep flags are single digits.
        const isFlag = arity === 7 && (read === 3 || read === 4);
        const token = take(isFlag ? FLAG : NUMBER, data, at);
        if (!token) {
          break;
        }
        at += token.length;
        at += take(SEPARATOR, data, at)?.length ?? 0;
      }
      if (read === 0 && segments > 0) {
        break;
      }
      if (read < arity) {
        return `"${command}" is missing a number at ${at}: "${data.slice(at, at + 24)}"`;
      }
      segments += 1;
    }
    at += take(SEPARATOR, data, at)?.length ?? 0;
  }
  return null;
}

describe("pathError", () => {
  test("reads whole path data", () => {
    expect(pathError("M2 2v13h20v-13h-20zm18 11h-16v-9h16v9z")).toBeNull();
    expect(pathError("M12.26 0l.26 0 .26.01.25.01")).toBeNull();
    expect(pathError("M0,0 a5 5 0 011 1 C1 2 3 4 5 6")).toBeNull();
  });

  test("finds numbers run together", () => {
    // What a careless rounding of "M12.258.001l.256.004" made of it.
    expect(pathError("M12.260l0.2600.260.010")).not.toBeNull();
    expect(pathError("M1 2 L3")).not.toBeNull();
    expect(pathError("L1 2")).not.toBeNull();
  });
});

describe("diagrams", () => {
  test("every Mermaid chart of the docs is drawn", () => {
    const missing = SOURCES.flatMap(({ file, source }) =>
      chartsInSource(source)
        .map((chart) => chartKey(chart))
        .filter((key) => !MERMAID[key])
        .map((key) => `${file}: chart ${key}`),
    );
    expect(missing).toEqual([]);
  });

  test("every sketch of the docs is exported", () => {
    const missing = SOURCES.flatMap(({ file, source }) =>
      [...source.matchAll(SKETCH_NAME)]
        .map((match) => match[1] ?? "")
        .filter(
          (name) =>
            !(
              SKETCHES[name] &&
              existsSync(join(ROOT, "public", "diagrams", `${name}.svg`))
            ),
        )
        .map((name) => `${file}: sketch ${name}`),
    );
    expect(missing).toEqual([]);
  });

  test("every drawn chart has valid path data", () => {
    const broken = Object.entries(MERMAID).flatMap(([key, svg]) =>
      [...svg.matchAll(PATH_DATA)].flatMap((match) => {
        const error = pathError(match[1] ?? "");
        return error ? [`chart ${key}: ${error}`] : [];
      }),
    );
    expect(broken).toEqual([]);
  });

  test("no chart carries symbols it never uses", () => {
    const unused = Object.entries(MERMAID).flatMap(([key, svg]) =>
      [...svg.matchAll(SYMBOL_ID)]
        .map((match) => match[1] ?? "")
        .filter((id) => !svg.includes(`href="#${id}"`))
        .map((id) => `chart ${key}: ${id}`),
    );
    expect(unused).toEqual([]);
  });
});
