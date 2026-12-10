import { describe, expect, test } from "bun:test";

import { docsMdxOptions } from "./mdx-options";
import { remarkSiteUrls } from "./remark-site-urls";

function pluginFn(plugin: unknown) {
  return Array.isArray(plugin) ? plugin[0] : plugin;
}

describe("docsMdxOptions", () => {
  // The live docs showed raw `%GAME_DNS_ZONE%` and `%API_URL%` on 27 pages
  // while the plugin sat only in `source.config.ts`, which the collection's
  // own options replace.
  test("swaps the site tokens before the search index is built", async () => {
    const options = await docsMdxOptions("bundler");
    const plugins = (options.remarkPlugins ?? []).map(pluginFn);
    const tokens = plugins.indexOf(remarkSiteUrls);
    const structure = plugins.findIndex(
      (plugin) => (plugin as { name?: string }).name === "remarkStructure",
    );
    expect(tokens).toBeGreaterThanOrEqual(0);
    expect(structure).toBeGreaterThan(tokens);
  });
});
