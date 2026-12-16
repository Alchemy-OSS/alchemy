/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/*
 * The pages customers read describe the hosted service: it runs on Microsoft
 * Azure, every server is paid monthly and nothing is free or a preview.
 * Hetzner is one of the clouds a self-hosted platform can use, so a section
 * that names it says so. The operator guides are left out.
 */

const CONTENT = join(import.meta.dir, "..", "..", "content", "docs");
const OPERATOR_PAGES = /^(?:self-hosting|api)[\\/]/;
const SELF_HOSTED = /self-hosted|^## For operators/m;
const NOT_ON_SALE =
  /free trial|free tier|free during|during the preview|preview pric|contabo/i;

function customerPages(): { name: string; source: string }[] {
  return readdirSync(CONTENT, { recursive: true })
    .map(String)
    .filter((name) => name.endsWith(".mdx"))
    .filter((name) => !OPERATOR_PAGES.test(name))
    .map((name) => ({
      name,
      source: readFileSync(join(CONTENT, name), "utf8").replaceAll(
        "\r\n",
        "\n",
      ),
    }));
}

/** The sections that name Hetzner without saying that it is for self-hosting. */
function unexplainedHetzner(source: string): string[] {
  const [lead = "", ...sections] = source.split(/^(?=## )/m);
  if (lead.includes("Hetzner") && SELF_HOSTED.test(lead)) {
    return [];
  }
  return [lead, ...sections]
    .filter((part) => part.includes("Hetzner") && !SELF_HOSTED.test(part))
    .map((part) => part.split("\n", 1)[0] ?? "");
}

describe("what the customer pages say about the hosted service", () => {
  const pages = customerPages();

  test("finds the pages", () => {
    expect(pages.length).toBeGreaterThan(20);
  });

  test("Hetzner is only named for self-hosted platforms", () => {
    expect(
      pages.flatMap(({ name, source }) =>
        unexplainedHetzner(source).map((section) => `${name}: ${section}`),
      ),
    ).toEqual([]);
  });

  test("no trial, free tier or preview wording", () => {
    expect(
      pages
        .filter(({ source }) => NOT_ON_SALE.test(source))
        .map(({ name }) => name),
    ).toEqual([]);
  });

  test("a section about Hetzner without the note is found", () => {
    expect(unexplainedHetzner("## Plans\n\nYour Hetzner VM.\n")).toEqual([
      "## Plans",
    ]);
    expect(
      unexplainedHetzner("## Plans\n\nOn a self-hosted Hetzner platform.\n"),
    ).toEqual([]);
  });
});
