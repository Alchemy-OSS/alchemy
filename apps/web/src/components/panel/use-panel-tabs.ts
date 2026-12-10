"use client";

import { useQueryClient } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { type SyntheticEvent, useEffect, useMemo, useRef } from "react";

import { canSeeTab, gameHasTab } from "@/lib/panel/access";
import {
	createHoverIntent,
	panelTabSegment,
	prefetchPanelTab,
} from "@/lib/panel/prefetch";
import {
	PANEL_SECTIONS,
	type SectionTab,
	sectionTabs,
} from "@/lib/panel/sections";

import { usePanel } from "./panel-context";

/**
 * The sections of the open server that this visitor may open and its game
 * has, as links: the tab strip from `md` up and the bottom bar below it
 * show the same list.
 */
export function usePanelSectionTabs(): SectionTab[] {
	const { access, basePath, game } = usePanel();
	const pathname = usePathname();
	const allowed = useMemo(
		() =>
			PANEL_SECTIONS.filter(
				(tab) => canSeeTab(access, tab.segment) && gameHasTab(game, tab.segment)
			),
		[access, game]
	);
	return useMemo(
		() => sectionTabs(allowed, basePath, pathname),
		[allowed, basePath, pathname]
	);
}

/**
 * Loads a tab's data when its link is focused or touched, or when the pointer
 * rests on it, so the tab opens with its content instead of a skeleton.
 * Spread the result on the link. The links also carry `prefetch`: the tab
 * pages are tiny, and loading them whole ahead of time means a click needs
 * no round trip to the web server either.
 */
export function useTabWarmup() {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const serverRef = useRef(server);
	useEffect(() => {
		serverRef.current = server;
	}, [server]);
	const intent = useMemo(
		() =>
			createHoverIntent((link: HTMLAnchorElement) => {
				if (link.getAttribute("aria-current") === "page") {
					return;
				}
				const { current } = serverRef;
				const segment = panelTabSegment(
					link.getAttribute("href") ?? "",
					current.id
				);
				prefetchPanelTab(queryClient, current.id, segment, current);
			}),
		[queryClient]
	);
	useEffect(() => intent.cancel, [intent]);
	return useMemo(
		() => ({
			onFocus: (event: SyntheticEvent<HTMLAnchorElement>) =>
				intent.now(event.currentTarget),
			onPointerEnter: (event: SyntheticEvent<HTMLAnchorElement>) =>
				intent.enter(event.currentTarget),
			onPointerLeave: intent.cancel,
			onTouchStart: (event: SyntheticEvent<HTMLAnchorElement>) =>
				intent.now(event.currentTarget),
		}),
		[intent]
	);
}
