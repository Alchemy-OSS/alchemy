"use client";

import { Gauge } from "lucide-react";
import { useMemo } from "react";

import {
	type PanelTab,
	PanelTabBar,
	type PanelTabLinkProps,
} from "@/components/panel-tab-bar";
import { PHONE_BAR_SECTIONS } from "@/lib/panel/sections";

import { GuardedLink } from "./navigation-guard";
import { usePanel } from "./panel-context";
import { SECTION_ICONS } from "./section-icons";
import { usePanelSectionTabs, useTabWarmup } from "./use-panel-tabs";

/**
 * A section link of the bar: it asks before leaving unsaved changes, as the
 * tab strip does, and starts loading the section's data on touch.
 */
function ServerTabLink(props: PanelTabLinkProps) {
	const warm = useTabWarmup();
	return <GuardedLink {...props} prefetch {...warm} />;
}

/**
 * The server panel's sections on phones: the overview, console, files and
 * settings along the bottom edge (or the next sections this visitor may
 * open), every other section in "More". The tab strip at the top of the
 * panel does this from `md` up.
 */
export function ServerTabBar() {
	const { server } = usePanel();
	const sections = usePanelSectionTabs();
	const tabs = useMemo<PanelTab[]>(
		() =>
			sections.map((section) => ({
				active: section.active,
				href: section.href,
				icon: SECTION_ICONS[section.segment] ?? Gauge,
				id: section.id,
				label: section.label,
			})),
		[sections]
	);
	return (
		<PanelTabBar
			description="The other sections of this server, then account, support and theme."
			label="Server sections"
			LinkComponent={ServerTabLink}
			primary={PHONE_BAR_SECTIONS}
			tabs={tabs}
			title={server.name}
		/>
	);
}
