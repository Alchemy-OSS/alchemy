"use client";

import { Gift, type LucideIcon, Server, ServerCog, Tag } from "lucide-react";
import { usePathname } from "next/navigation";
import { useMemo } from "react";

import { type PanelTab, PanelTabBar } from "@/components/panel-tab-bar";
import { useComplimentaryOptions } from "@/lib/admin-servers";
import { operatorTabItems } from "@/lib/panel-tab-bar";

const ICONS: Record<string, LucideIcon> = {
	complimentary: Gift,
	fleet: ServerCog,
	prices: Tag,
	servers: Server,
};

/**
 * The operator panel's tab bar on phones: Fleet, Prices, the complimentary
 * server form (when a cloud is set up for it), the way back to the servers,
 * and More. Operators only; everyone else sees no operator pages.
 */
export function OperatorTabBar() {
	const pathname = usePathname();
	const { isAdmin, offered } = useComplimentaryOptions();
	const tabs = useMemo<PanelTab[]>(
		() =>
			operatorTabItems(pathname, { complimentary: offered }).map((item) => ({
				...item,
				icon: ICONS[item.id] ?? Server,
			})),
		[offered, pathname]
	);
	if (!isAdmin) {
		return null;
	}
	return (
		<PanelTabBar
			description="Account, support and theme."
			label="Operator sections"
			tabs={tabs}
			title="Operator"
		/>
	);
}
