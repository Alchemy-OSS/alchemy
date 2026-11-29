"use client";

import { useTreeContext } from "fumadocs-ui/contexts/tree";
import { Container } from "fumadocs-ui/layouts/docs/slots/container";
import { SidebarTrigger } from "fumadocs-ui/layouts/docs/slots/sidebar";
import { Menu } from "lucide-react";
import type { ComponentProps } from "react";

import { realmIdOf } from "@/lib/realms";

import { BAR_ITEM, BarItemBody, MobileBar } from "./mobile-bar";
import { SiteFooter } from "./site-footer";
import { SiteHeader } from "./site-header";

/**
 * The frame of a docs page: the site header above the docs grid and the site
 * footer below it. It replaces the container of the docs layout, so the
 * "Menu" place of the phone bottom bar can open the docs sidebar.
 *
 * The docs grid carries the realm of the open page in `data-realm`, which
 * global.css turns into the accent colour of the sidebar, the page and its
 * outline. The header and the footer stay neutral.
 */
export function DocsShell(props: ComponentProps<"div">) {
  const { root } = useTreeContext();
  // The root of the open page: a realm's folder, or the whole tree on a page
  // outside every realm, whose id names none.
  const realm = realmIdOf(root.$id);
  return (
    <>
      <SiteHeader />
      <Container {...props} data-realm={realm ?? undefined} />
      <SiteFooter className="relative z-20" />
      <MobileBar
        menu={
          <SidebarTrigger className={BAR_ITEM}>
            <BarItemBody icon={Menu} label="Menu" />
          </SidebarTrigger>
        }
      />
    </>
  );
}

/** The sidebar keeps no logo of its own: the header above it has one. */
export function NoTitle() {
  return null;
}
