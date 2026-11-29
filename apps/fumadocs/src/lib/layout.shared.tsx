import type { DocsLayoutProps } from "fumadocs-ui/layouts/docs";

import { DocsShell, NoTitle } from "@/components/site/docs-shell";
import { RealmChip } from "@/components/site/realm-chip";
import { SiteLinks } from "@/components/site/site-header";

import { pagesOf, realmIdOf } from "./realms";
import { gitConfig } from "./shared";

/**
 * Options of the docs layout. The site header carries the logo, the search
 * and the theme switch, so the sidebar shows the realm picker and the pages of
 * the current realm, and nothing else.
 */
export function docsOptions(): Omit<DocsLayoutProps, "tree"> {
  return {
    githubUrl: gitConfig
      ? `https://github.com/${gitConfig.user}/${gitConfig.repo}`
      : undefined,
    links: [
      {
        // The app's own links, above the page tree in the phone drawer.
        children: (
          <SiteLinks className="site-accent mb-4 border-b pb-4 md:hidden" />
        ),
        on: "menu",
        type: "custom",
      },
    ],
    nav: { enabled: false },
    searchToggle: { enabled: false },
    sidebar: { collapsible: false },
    slots: { container: DocsShell, navTitle: NoTitle },
    tabs: {
      // One entry of the realm picker per root folder: its icon on a tile of
      // the realm's colour, leading to the first page of the realm.
      transform(option, node) {
        const realm = realmIdOf(node.$id);
        if (!realm) {
          return option;
        }
        return {
          ...option,
          description: undefined,
          icon: (
            // A larger tile in the phone drawer, with the icon held at 20px.
            <RealmChip
              className="max-md:rounded-lg max-md:[&_svg]:size-5"
              realm={realm}
            >
              {node.icon}
            </RealmChip>
          ),
          url: pagesOf(node)[0]?.url ?? option.url,
        };
      },
    },
    themeSwitch: { enabled: false },
  };
}
