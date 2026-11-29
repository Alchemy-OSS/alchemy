/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import type * as PageTree from "fumadocs-core/page-tree";

import { pagesOf, realmIdOf, realmsOf, realmTrail } from "./realms";

const page = (name: string, url: string): PageTree.Item => ({
  name,
  type: "page",
  url,
});

const folder = (
  id: string,
  name: string,
  children: PageTree.Node[],
  extra: Partial<PageTree.Folder> = {},
): PageTree.Folder => ({ $id: id, children, name, type: "folder", ...extra });

const TREE: PageTree.Root = {
  children: [
    folder("(start)", "Get started", [page("Quickstart", "/docs/quickstart")], {
      description: "First steps.",
      index: page("Introduction", "/docs"),
      root: true,
    }),
    folder(
      "(help)",
      "Help",
      [
        folder(
          "(help)/troubleshooting",
          "Troubleshooting",
          [page("TF2", "/docs/troubleshooting/tf2")],
          { index: page("Troubleshooting", "/docs/troubleshooting") },
        ),
        page("Status", "/docs/status"),
      ],
      { root: true },
    ),
    folder("drafts", "Drafts", [page("Draft", "/docs/drafts/a")], {
      root: true,
    }),
  ],
  name: "Docs",
};

describe("realmIdOf", () => {
  test("drops the brackets of a folder group", () => {
    expect(realmIdOf("(start)")).toBe("start");
    expect(realmIdOf("self-hosting")).toBe("self-hosting");
  });

  test("skips the prefix of an id", () => {
    expect(realmIdOf("en:(help)")).toBe("help");
  });

  test("names the realm of a folder inside it", () => {
    expect(realmIdOf("api/reference")).toBe("api");
    expect(realmIdOf("(help)/troubleshooting")).toBe("help");
  });

  test("knows no realm for other folders", () => {
    expect(realmIdOf("drafts")).toBeNull();
    expect(realmIdOf(undefined)).toBeNull();
  });
});

describe("realmsOf", () => {
  const realms = realmsOf(TREE);

  test("lists the known root folders in tree order", () => {
    expect(realms.map((realm) => realm.id)).toEqual(["start", "help"]);
  });

  test("leads to the index page, or to the first page below", () => {
    expect(realms.map((realm) => realm.href)).toEqual([
      "/docs",
      "/docs/troubleshooting",
    ]);
  });

  test("keeps the pages in sidebar order", () => {
    const help = realms[1];
    expect(help ? pagesOf(help.folder).map((item) => item.url) : []).toEqual([
      "/docs/troubleshooting",
      "/docs/troubleshooting/tf2",
      "/docs/status",
    ]);
  });
});

describe("realmTrail", () => {
  test("names the folders between the realm and the page", () => {
    const trail = realmTrail(TREE, "/docs/troubleshooting/tf2");
    expect(trail?.realm.id).toBe("help");
    expect(trail?.folders).toEqual(["Troubleshooting"]);
  });

  test("has no folders for a page at the top of its realm", () => {
    expect(realmTrail(TREE, "/docs")?.folders).toEqual([]);
    expect(realmTrail(TREE, "/docs/status")?.folders).toEqual([]);
  });

  test("does not put the index page of a folder under its own folder", () => {
    expect(realmTrail(TREE, "/docs/troubleshooting")?.folders).toEqual([]);
  });

  test("is null for a page outside every realm", () => {
    expect(realmTrail(TREE, "/docs/drafts/a")).toBeNull();
  });
});
