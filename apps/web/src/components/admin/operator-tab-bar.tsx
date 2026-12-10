"use client";

import { type LucideIcon, Server, ServerCog, Tag } from "lucide-react";
import { usePathname } from "next/navigation";
import { useMemo } from "react";

import { type PanelTab, PanelTabBar } from "@/components/panel-tab-bar";
import { operatorTabItems } from "@/lib/panel-tab-bar";
import { useAccount } from "@/lib/use-billing";

const ICONS: Record<string, LucideIcon> = {
	fleet: ServerCog,
	prices: Tag,
	servers: Server,
};

/**
 * The operator panel's tab bar on phones: Fleet, Prices, the way back to the
 * servers, and More. Operators only; everyone else sees no operator pages.
 */
export function OperatorTabBar() {
	const pathname = usePathname();
	const account = useAccount();
	const tabs = useMemo<PanelTab[]>(
		() =>
			operatorTabItems(pathname).map((item) => ({
				...item,
				icon: ICONS[item.id] ?? Server,
			})),
		[pathname]
	);
	if (account.data?.isAdmin !== true) {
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
