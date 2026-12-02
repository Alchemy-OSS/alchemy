import type * as PageTree from "fumadocs-core/page-tree";

/*
 * Realms of the docs.
 *
 * A realm is a root folder of `content/docs`: a `meta.json` with `root: true`
 * that carries the realm's title, description and icon. Inside a realm the
 * sidebar shows that realm alone, and the realm picker above it switches
 * between them. Each realm owns an accent colour, `--realm-<id>` in
 * global.css, that tints its icon and the highlights of its pages.
 *
 * Folders in brackets, such as `(start)`, group pages without adding to
 * their URL, so a page can change realm and keep its address.
 *
 * To add a realm: create the folder with its `meta.json`, list it in
 * `content/docs/meta.json`, then add its id here and its colour in
 * global.css (light and dark).
 */
export const REALM_IDS = [
  "start",
  "games",
  "panel",
  "platform",
  "account",
  "help",
  "api",
  "ai-agents",
  "self-hosting",
] as const;

export type RealmId = (typeof REALM_IDS)[number];

const GROUP_BRACKETS = /^\((.+)\)$/;

function isRealmId(value: string): value is RealmId {
  return (REALM_IDS as readonly string[]).includes(value);
}

/**
 * The realm of a folder, from the id that Fumadocs gives its node: the
 * folder's path under `content/docs`, such as `(start)` or `api/reference`,
 * after an optional `prefix:`. The first folder of the path names the realm.
 */
export function realmIdOf(folderId: string | undefined): RealmId | null {
  if (!folderId) {
    return null;
  }
  const path = folderId.split(":").at(-1) ?? "";
  const name = path.split("/")[0] ?? "";
  const id = name.replace(GROUP_BRACKETS, "$1");
  return isRealmId(id) ? id : null;
}

/** The accent colour of a realm, as a CSS value. */
export function realmColor(id: RealmId): string {
  return `var(--realm-${id})`;
}

/** Every page of a folder, in sidebar order, its index page first. */
export function pagesOf(folder: PageTree.Folder): PageTree.Item[] {
  const pages: PageTree.Item[] = folder.index ? [folder.index] : [];
  for (const child of folder.children) {
    if (child.type === "page") {
      pages.push(child);
    } else if (child.type === "folder") {
      pages.push(...pagesOf(child));
    }
  }
  return pages;
}

export interface Realm {
  description?: string;
  folder: PageTree.Folder;
  /** The first page of the realm, where the realm picker leads. */
  href: string;
  icon?: PageTree.Folder["icon"];
  id: RealmId;
  pages: PageTree.Item[];
  title: string;
}

function findRealms(node: PageTree.Root | PageTree.Folder, found: Realm[]) {
  for (const child of node.children) {
    if (child.type !== "folder") {
      continue;
    }
    const id = child.root ? realmIdOf(child.$id) : null;
    const pages = id ? pagesOf(child) : [];
    const first = pages[0];
    if (id && first) {
      found.push({
        description:
          typeof child.description === "string" ? child.description : undefined,
        folder: child,
        href: first.url,
        icon: child.icon,
        id,
        pages,
        title: typeof child.name === "string" ? child.name : id,
      });
    } else {
      findRealms(child, found);
    }
  }
}

/** The realms of a page tree, in the order of `content/docs/meta.json`. */
export function realmsOf(tree: PageTree.Root): Realm[] {
  const found: Realm[] = [];
  findRealms(tree, found);
  return found;
}

function foldersTo(folder: PageTree.Folder, url: string): string[] | null {
  if (folder.index?.url === url) {
    return [];
  }
  for (const child of folder.children) {
    if (child.type === "page" && child.url === url) {
      return [];
    }
    if (child.type === "folder") {
      // The index page of a folder stands for the folder: it does not sit
      // under its own title.
      if (child.index?.url === url) {
        return [];
      }
      const below = foldersTo(child, url);
      if (below) {
        return typeof child.name === "string" ? [child.name, ...below] : below;
      }
    }
  }
  return null;
}

export interface RealmTrail {
  /** Titles of the folders between the realm and the page, outermost first. */
  folders: string[];
  realm: Realm;
}

/** Where a page sits: its realm and the folders on the way down to it. */
export function realmTrail(
  tree: PageTree.Root,
  url: string,
): RealmTrail | null {
  for (const realm of realmsOf(tree)) {
    const folders = foldersTo(realm.folder, url);
    if (folders) {
      return { folders, realm };
    }
  }
  return null;
}
