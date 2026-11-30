"use client";

import { supportsWorlds } from "@alchemy/shared/worlds";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@alchemy/ui/components/popover";
import { cn } from "@alchemy/ui/lib/utils";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { CopyButton } from "@/components/copy-button";
import { ServerStatusBadge } from "@/components/server-status-badge";
import { canSeeTab } from "@/lib/panel/access";
import { ADDRESS_COPIED_EVENT } from "@/lib/panel/getting-started";
import {
	createHoverIntent,
	panelTabSegment,
	prefetchPanelTab,
} from "@/lib/panel/prefetch";
import { PANEL_SECTIONS, sectionHref } from "@/lib/panel/sections";
import { useServerSocket } from "@/lib/panel/use-server-socket";

import { GuardedLink } from "./navigation-guard";
import { usePanel } from "./panel-context";
import { CompactPowerControls } from "./power-controls";

/**
 * Height of the site header the strip sticks under (h-14). Phones have no
 * header (the bottom bar replaces it), so there the strip sticks to the top.
 */
const HEADER_HEIGHT = 56;

const TAB_LINK =
	"relative flex h-11 items-center whitespace-nowrap text-muted-foreground text-sm outline-none transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:underline focus-visible:underline-offset-4";

const ACTIVE_UNDERLINE =
	"text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-foreground";

/** Which edges of the scrollable tab strip have hidden tabs behind them. */
function useEdgeFades(ref: React.RefObject<HTMLElement | null>) {
	const [edges, setEdges] = useState({ end: false, start: false });
	const update = useCallback(() => {
		const el = ref.current;
		if (!el) {
			return;
		}
		const start = el.scrollLeft > 1;
		const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
		setEdges((prev) =>
			prev.start === start && prev.end === end ? prev : { end, start }
		);
	}, [ref]);
	useEffect(() => {
		const el = ref.current;
		if (!el) {
			return;
		}
		update();
		const observer = new ResizeObserver(update);
		observer.observe(el);
		return () => observer.disconnect();
	}, [ref, update]);
	return { edges, update };
}

/**
 * True once the strip is stuck under the site header, i.e. the server header
 * above it has scrolled away. The sentinel sits right above the strip.
 */
function useStuck(ref: React.RefObject<HTMLElement | null>): boolean {
	const [stuck, setStuck] = useState(false);
	useEffect(() => {
		const el = ref.current;
		if (!el) {
			return;
		}
		const observer = new IntersectionObserver(
			([entry]) => {
				if (entry) {
					setStuck(
						!entry.isIntersecting &&
							entry.boundingClientRect.top <= HEADER_HEIGHT
					);
				}
			},
			{ rootMargin: `-${HEADER_HEIGHT + 1}px 0px 0px 0px` }
		);
		observer.observe(el);
		return () => observer.disconnect();
	}, [ref]);
	return stuck;
}

function announceAddressCopied() {
	window.dispatchEvent(new Event(ADDRESS_COPIED_EVENT));
}

/**
 * What the server header offers, in small, for when it has scrolled away:
 * status, the everyday power actions and the address. Editing a config deep
 * down a page and restarting is one click, without scrolling back up.
 */
function StuckActions() {
	const { server } = usePanel();
	const socket = useServerSocket();
	return (
		<div className="motion-safe:fade-in hidden shrink-0 items-center gap-1 pl-4 motion-safe:animate-in motion-safe:duration-200 md:flex">
			<span className="max-w-40 truncate font-medium text-[13px]">
				{server.name}
			</span>
			<ServerStatusBadge
				className="mr-1 ml-1"
				live={false}
				powerState={socket.powerState ?? server.powerState}
				status={server.status}
			/>
			<CompactPowerControls />
			{server.connectAddress ? (
				<CopyButton
					label="Copy address"
					onCopied={announceAddressCopied}
					value={server.connectAddress}
				/>
			) : null}
		</div>
	);
}

/** Width of the edge fade that hints at tabs scrolled out of view. */
const FADE = "32px";

/** A mask that fades out whichever edge has hidden tabs behind it. */
function edgeMask(edges: { end: boolean; start: boolean }): string | undefined {
	if (!(edges.start || edges.end)) {
		return;
	}
	const start = edges.start ? `transparent, black ${FADE}` : "black";
	const end = edges.end ? `black calc(100% - ${FADE}), transparent` : "black";
	return `linear-gradient(to right, ${start}, ${end})`;
}

interface NavTab {
	active: boolean;
	href: string;
	label: string;
	more: boolean;
}

function MoreTabs({ tabs }: { tabs: NavTab[] }) {
	const [open, setOpen] = useState(false);
	const pathname = usePathname();
	const activeTab = tabs.find((tab) => tab.active);
	const warm = useTabWarmup();
	const onOpenChange = useCallback((next: boolean) => setOpen(next), []);
	const close = useCallback(() => setOpen(false), []);

	// Close once a link inside has navigated.
	useEffect(() => {
		if (pathname) {
			setOpen(false);
		}
	}, [pathname]);

	return (
		<Popover onOpenChange={onOpenChange} open={open}>
			<PopoverTrigger
				className={cn(
					TAB_LINK,
					"gap-1 bg-transparent",
					activeTab && ACTIVE_UNDERLINE
				)}
			>
				{activeTab ? activeTab.label : "More"}
				<ChevronDown aria-hidden className="size-3.5 opacity-60" />
			</PopoverTrigger>
			<PopoverContent align="end" className="w-44 gap-0 p-1">
				<ul aria-label="More sections" className="flex flex-col">
					{tabs.map((tab) => (
						<li key={tab.label}>
							<GuardedLink
								aria-current={tab.active ? "page" : undefined}
								className={cn(
									"flex h-8 items-center rounded-sm px-2 text-muted-foreground text-sm outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground",
									tab.active && "text-foreground"
								)}
								href={tab.href}
								onClick={close}
								prefetch
								{...warm}
							>
								{tab.label}
							</GuardedLink>
						</li>
					))}
				</ul>
			</PopoverContent>
		</Popover>
	);
}

/**
 * Loads a tab's data when its link is focused or touched, or when the pointer
 * rests on it, so the tab opens with its content instead of a skeleton.
 * Spread the result on the link. The links also carry `prefetch`: the tab
 * pages are tiny, and loading them whole ahead of time means a click needs
 * no round trip to the web server either.
 */
function useTabWarmup() {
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
			onFocus: (event: React.SyntheticEvent<HTMLAnchorElement>) =>
				intent.now(event.currentTarget),
			onPointerEnter: (event: React.SyntheticEvent<HTMLAnchorElement>) =>
				intent.enter(event.currentTarget),
			onPointerLeave: intent.cancel,
			onTouchStart: (event: React.SyntheticEvent<HTMLAnchorElement>) =>
				intent.now(event.currentTarget),
		}),
		[intent]
	);
}

export function PanelNav() {
	const { access, basePath, game } = usePanel();
	const warm = useTabWarmup();
	const pathname = usePathname();
	const scrollerRef = useRef<HTMLElement>(null);
	const sentinelRef = useRef<HTMLDivElement>(null);
	const stuck = useStuck(sentinelRef);
	const { edges, update } = useEdgeFades(scrollerRef);
	const allowed = useMemo(
		() =>
			PANEL_SECTIONS.filter(
				(tab) =>
					canSeeTab(access, tab.segment) &&
					(tab.segment !== "worlds" || supportsWorlds(game.id))
			),
		[access, game.id]
	);
	const tabs: NavTab[] = allowed.map((tab) => {
		const href = sectionHref(basePath, tab.segment);
		const active = tab.segment
			? pathname === href || pathname.startsWith(`${href}/`)
			: pathname === basePath;
		return { active, href, label: tab.label, more: tab.more };
	});
	const overflow = tabs.filter((tab) => tab.more);
	const activeHref = tabs.find((tab) => tab.active)?.href;

	// Keep the active tab visible on narrow screens.
	useEffect(() => {
		const el = scrollerRef.current;
		const active = activeHref
			? el?.querySelector<HTMLElement>(`a[href="${activeHref}"]`)
			: null;
		// A section folded into "More" has a hidden link: nothing to scroll to.
		if (!(el && active?.offsetParent) || el.scrollWidth <= el.clientWidth) {
			return;
		}
		const target =
			active.offsetLeft - (el.clientWidth - active.offsetWidth) / 2;
		el.scrollTo({ behavior: "smooth", left: Math.max(0, target) });
	}, [activeHref]);

	return (
		<>
			<div aria-hidden className="h-0" ref={sentinelRef} />
			<div
				className="sticky top-0 z-30 -mx-4 mt-0! flex items-center border-b bg-background sm:mx-0 md:top-14"
				data-panel-nav=""
				data-stuck={stuck ? "" : undefined}
			>
				<nav
					aria-label="Server panel"
					className="min-w-0 flex-1 scroll-px-4 overflow-x-auto px-4 [scrollbar-width:none] sm:px-0 [&::-webkit-scrollbar]:hidden"
					onScroll={update}
					ref={scrollerRef}
					style={{ maskImage: edgeMask(edges) }}
				>
					{/* From lg up there is room for every section. Below it the
					    rarely used ones fold into "More", as they always did. */}
					<ul className="flex min-w-max gap-6">
						{tabs.map((tab) => (
							<li
								className={tab.more ? "hidden lg:block" : undefined}
								key={tab.label}
							>
								<GuardedLink
									aria-current={tab.active ? "page" : undefined}
									className={cn(TAB_LINK, tab.active && ACTIVE_UNDERLINE)}
									href={tab.href}
									prefetch
									{...warm}
								>
									{tab.label}
								</GuardedLink>
							</li>
						))}
						{overflow.length > 0 ? (
							<li className="lg:hidden">
								<MoreTabs tabs={overflow} />
							</li>
						) : null}
					</ul>
				</nav>
				{stuck ? <StuckActions /> : null}
			</div>
		</>
	);
}
