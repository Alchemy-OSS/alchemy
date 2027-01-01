"use client";

import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
} from "@alchemy/ui/components/sheet";
import { type LucideIcon, Menu } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
	type ComponentType,
	type MouseEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useState,
} from "react";

import { type PanelTabItem, splitPanelTabs } from "@/lib/panel-tab-bar";

import {
	BAR_ITEM,
	BAR_NAV,
	BarItemBody,
	BOTTOM_SHEET,
	SHEET_ROW,
	SheetDivider,
} from "./mobile-bar-parts";
import { MoreContent } from "./mobile-more-content";

/*
 * A panel's navigation on phones (below `md`): its main sections along the
 * bottom edge with an icon and a short label, the others in a "More" sheet
 * together with the account, the theme and signing out. While it is on the
 * page it takes the place of the app's bar (mobile-bar.tsx), at the same
 * height, so `--mobile-bar-height` and everything that makes room for the
 * bar stay right. From `md` up it is hidden and the panel's own desktop
 * navigation is untouched. Which sections get a place is decided in
 * lib/panel-tab-bar.ts.
 */

export interface PanelTab extends PanelTabItem {
	icon: LucideIcon;
}

/** What a tab's link is given; a panel may pass its own link component. */
export interface PanelTabLinkProps {
	"aria-current"?: "page";
	children: ReactNode;
	className: string;
	href: string;
	onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
}

function NextTabLink({ href, ...props }: PanelTabLinkProps) {
	return <Link {...props} href={href as Route} />;
}

function current(active: boolean): "page" | undefined {
	return active ? "page" : undefined;
}

/** A section in the "More" sheet: a 48px row, icon first. */
function MoreRow({
	LinkComponent,
	onClick,
	tab: { active, href, icon: Icon, label },
}: {
	LinkComponent: ComponentType<PanelTabLinkProps>;
	onClick: () => void;
	tab: PanelTab;
}) {
	return (
		<LinkComponent
			aria-current={current(active)}
			className={SHEET_ROW}
			href={href}
			onClick={onClick}
		>
			<Icon aria-hidden />
			{label}
		</LinkComponent>
	);
}

export function PanelTabBar({
	description,
	label,
	LinkComponent = NextTabLink,
	primary,
	slots,
	tabs,
	title,
}: {
	/** Read to screen readers when the "More" sheet opens. */
	description: string;
	/** Name of the bar for screen readers, such as "Server sections". */
	label: string;
	/** Renders each link; plain Next.js links by default. */
	LinkComponent?: ComponentType<PanelTabLinkProps>;
	/** Ids of the sections that get a place in the bar first. */
	primary?: readonly string[];
	/** Places in the bar, "More" included. */
	slots?: number;
	tabs: readonly PanelTab[];
	/** Heading of the "More" sheet, such as the panel's name. */
	title: string;
}) {
	const pathname = usePathname();
	const [open, setOpen] = useState(false);
	const { bar, more, moreActive } = splitPanelTabs(tabs, { primary, slots });
	const toggle = useCallback(() => setOpen((was) => !was), []);
	const close = useCallback(() => setOpen(false), []);

	// Close the sheet once a link has navigated.
	useEffect(() => {
		if (pathname) {
			setOpen(false);
		}
	}, [pathname]);

	return (
		<>
			<nav
				aria-label={label}
				className={BAR_NAV}
				data-mobile-bar=""
				data-panel-tab-bar=""
			>
				<ul className="mx-auto flex max-w-md px-1">
					{bar.map((tab) => (
						<li className="min-w-0 flex-1" key={tab.id}>
							<LinkComponent
								aria-current={current(tab.active)}
								className={BAR_ITEM}
								href={tab.href}
							>
								<BarItemBody
									active={tab.active}
									icon={tab.icon}
									label={tab.label}
								/>
							</LinkComponent>
						</li>
					))}
					<li className="min-w-0 flex-1">
						<button
							aria-current={current(moreActive)}
							aria-expanded={open}
							aria-haspopup="dialog"
							className={BAR_ITEM}
							onClick={toggle}
							type="button"
						>
							<BarItemBody active={moreActive} icon={Menu} label="More" />
						</button>
					</li>
				</ul>
			</nav>
			<Sheet onOpenChange={setOpen} open={open} side="bottom">
				<SheetContent className={BOTTOM_SHEET} side="bottom">
					<SheetHeader>
						<SheetTitle className="truncate pr-8 text-[15px]">
							{title}
						</SheetTitle>
						<SheetDescription className="sr-only">
							{description}
						</SheetDescription>
					</SheetHeader>
					{more.length > 0 ? (
						<>
							<ul aria-label={`More of ${title}`} className="px-2">
								{more.map((tab) => (
									<li key={tab.id}>
										<MoreRow
											LinkComponent={LinkComponent}
											onClick={close}
											tab={tab}
										/>
									</li>
								))}
							</ul>
							<SheetDivider />
						</>
					) : null}
					<MoreContent githubStars={null} mode="app" />
				</SheetContent>
			</Sheet>
		</>
	);
}
