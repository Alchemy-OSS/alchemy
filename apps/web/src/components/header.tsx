"use client";

import { GAME_GROUPS } from "@alchemy/shared/game-groups";
import { buttonVariants } from "@alchemy/ui/components/button";
import { cn } from "@alchemy/ui/lib/utils";
import { ArrowRight, ChevronDown } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { authClient } from "@/lib/auth-client";
import { BRAND } from "@/lib/branding";
import { mobileBarMode } from "@/lib/mobile-bar";
import { routes } from "@/lib/routes";
import { DOCS_URL, docsHref } from "@/lib/site";

import { GameIcon } from "./game-icon";
import { GithubLink } from "./github-link";
import { Logo } from "./logo";
import { BAR_SHELL } from "./marketing/section";
import { ModeToggle } from "./mode-toggle";
import { ShortcutsOverview } from "./shortcuts-overview";
import UserMenu from "./user-menu";

/**
 * The sidebar's place while its code loads: same column, same width, so the
 * page beside it does not move (globals.css makes room for this attribute).
 */
function SidebarPlace() {
	return (
		<div
			aria-hidden="true"
			className="fixed inset-y-0 left-0 z-40 w-[var(--app-sidebar-width,15rem)] bg-sidebar max-md:hidden print:hidden"
			data-app-sidebar=""
		/>
	);
}

/** Only the signed-in app wears it, so public pages do not download it. */
const AppSidebar = dynamic(
	() => import("./app-sidebar").then((module) => module.AppSidebar),
	{ loading: SidebarPlace }
);

/** Only drawn with a session, so nobody else downloads it. */
const CommandPalette = dynamic(
	() => import("./command-palette").then((module) => module.CommandPalette),
	{ ssr: false }
);

const FOCUS_RING =
	"outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

const NAV_LINK = `rounded-md px-3 py-1.5 text-muted-foreground text-sm transition-colors hover:text-foreground aria-expanded:text-foreground ${FOCUS_RING}`;

const MENU_LINK =
	"inline-flex items-center gap-2.5 rounded-sm text-xl tracking-[-0.03em] outline-none transition-colors hover:text-muted-foreground focus-visible:underline";

function useActive() {
	const pathname = usePathname();
	return (prefix: string) =>
		pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** `aria-current="page"` for an active nav link. */
function current(active: boolean): "page" | undefined {
	return active ? "page" : undefined;
}

/**
 * Docs pages of the product menu; hidden without a docs site. The docs wear
 * this same header (apps/fumadocs/src/components/site/site-header.tsx), so
 * links to them open in place, like any other page. Keep the two in step.
 */
const PANEL_LINKS = [
	["Live console", "/docs/panel/console"],
	["File manager", "/docs/panel/files"],
	["Mods and plugins", "/docs/panel/mods"],
	["Backups", "/docs/panel/backups"],
	["Schedules", "/docs/panel/schedules"],
	[`Ask ${BRAND.name}`, "/docs/panel/ai-assistant"],
] as const;

const PLATFORM_LINKS = [
	["Hibernation", "/docs/hibernation"],
	["Regions", "/docs/regions"],
	["Static IP", "/docs/static-ip"],
	["Billing", "/docs/billing"],
	["API", "/docs/api"],
] as const;

function MenuColumn({
	title,
	children,
}: {
	title: string;
	children: React.ReactNode;
}) {
	return (
		<div>
			<p className="mb-3 text-muted-foreground text-sm">{title}</p>
			<ul className="space-y-1.5">{children}</ul>
		</div>
	);
}

function DocsMenuLinks({
	links,
}: {
	links: readonly (readonly [string, string])[];
}) {
	return links.map(([label, path]) => {
		const href = docsHref(path);
		return href ? (
			<li key={path}>
				<a className={MENU_LINK} href={href}>
					{label}
				</a>
			</li>
		) : null;
	});
}

/** What the open "Product" panel holds: the games, then the docs pages. */
function ProductPanel({ pathname }: { pathname: string }) {
	return (
		<div className={BAR_SHELL}>
			{/* Every game on one page, then the games in short sections and the docs pages, in rows of five from xl. The panel scrolls when it is taller than the window. */}
			<Link
				aria-current={current(pathname === routes.games)}
				className={cn(
					"mt-6 inline-flex items-center gap-1.5 rounded-sm text-sm underline-offset-4 outline-none transition-colors hover:underline focus-visible:underline",
					pathname === routes.games && "font-medium"
				)}
				href={routes.games}
			>
				All games
				<ArrowRight aria-hidden="true" className="size-3.5" />
			</Link>
			<div className="grid grid-cols-3 gap-x-8 gap-y-8 pt-6 pb-10 xl:grid-cols-[repeat(5,auto)] xl:justify-start xl:gap-x-12">
				{GAME_GROUPS.map((group) => (
					<MenuColumn key={group.id} title={group.title}>
						{group.games.map((game) => (
							<li key={game.id}>
								<Link className={MENU_LINK} href={routes.game(game.id)}>
									<GameIcon className="size-5" gameId={game.id} />
									{game.name}
								</Link>
							</li>
						))}
					</MenuColumn>
				))}
				{DOCS_URL ? (
					<>
						<MenuColumn title="Server panel">
							<DocsMenuLinks links={PANEL_LINKS} />
						</MenuColumn>
						<MenuColumn title="Platform">
							<DocsMenuLinks links={PLATFORM_LINKS} />
						</MenuColumn>
					</>
				) : null}
			</div>
		</div>
	);
}

/**
 * "Product" in the main nav: a full-width panel under the header with the
 * games and, when a docs site is configured, the panel and platform pages.
 * Its links are only built when it opens: closed, they were a sixth of every
 * page's HTML. The footer lists the same games for search engines.
 */
function ProductMenu({ active }: { active: boolean }) {
	const pathname = usePathname();
	const [open, setOpen] = useState(false);
	const ref = useRef<HTMLDivElement>(null);
	const toggle = useCallback(() => setOpen((value) => !value), []);

	// Close after a link has navigated.
	useEffect(() => {
		if (pathname) {
			setOpen(false);
		}
	}, [pathname]);

	// Close on Escape and on a press outside the trigger and the panel.
	useEffect(() => {
		if (!open) {
			return;
		}
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				setOpen(false);
			}
		};
		const onPress = (event: PointerEvent) => {
			if (!ref.current?.contains(event.target as Node)) {
				setOpen(false);
			}
		};
		document.addEventListener("keydown", onKey);
		document.addEventListener("pointerdown", onPress);
		return () => {
			document.removeEventListener("keydown", onKey);
			document.removeEventListener("pointerdown", onPress);
		};
	}, [open]);

	return (
		<div ref={ref}>
			<button
				aria-controls="product-menu"
				aria-expanded={open}
				className={cn(
					NAV_LINK,
					"flex items-center gap-1",
					active && "text-foreground"
				)}
				onClick={toggle}
				type="button"
			>
				Product
				<ChevronDown
					className={cn(
						"size-3 opacity-60 transition-transform duration-200",
						open && "rotate-180"
					)}
				/>
			</button>
			<div
				className="motion-safe:fade-in absolute inset-x-0 top-full max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain bg-background shadow-lg motion-safe:animate-in motion-safe:duration-200"
				hidden={!open}
				id="product-menu"
			>
				{open ? <ProductPanel pathname={pathname} /> : null}
			</div>
		</div>
	);
}

/**
 * The site header, from `md` up. On phones it is not shown: the bottom bar
 * (./mobile-bar.tsx) carries the navigation there. The command palette and
 * the shortcuts overview stay mounted here at every width.
 */
export default function Header({
	githubStars = null,
}: {
	/** Star count of the public repository, null when unknown. */
	githubStars?: number | null;
}) {
	const isActive = useActive();
	const pathname = usePathname();
	const { data: session, isPending } = authClient.useSession();
	// Signed in, the app pages wear a sidebar instead (./app-sidebar.tsx), the
	// same pages where phones show the app's bottom bar. While the session is
	// still loading, the pages only the app has (dashboard, servers) already
	// wear it, so the site header does not flash there first.
	const signedIn = isPending ? null : Boolean(session);
	if (mobileBarMode(pathname, signedIn) === "app") {
		return (
			<>
				<AppSidebar />
				{session ? <CommandPalette /> : null}
				{session ? <ShortcutsOverview /> : null}
			</>
		);
	}
	// Signed in, the dashboard's own "New server" is the create action.
	const showDeploy = !(isPending || session);

	return (
		<header className="sticky top-0 z-40 bg-background/80 backdrop-blur-md max-md:hidden">
			<div
				// Logo and the main nav on the left, account controls on the right,
				// the same as the docs header. Only the app (sidebar) centres things.
				className={cn(
					BAR_SHELL,
					"flex h-16 items-center justify-between gap-4"
				)}
			>
				<div className="flex items-center gap-5">
					<Link
						aria-label={`${BRAND.shortName} home`}
						className={cn("rounded-md", FOCUS_RING)}
						href={routes.home}
					>
						<Logo />
					</Link>
					<nav aria-label="Main" className="hidden items-center md:flex">
						<ProductMenu active={isActive("/games")} />
						<Link
							aria-current={current(isActive("/pricing"))}
							className={cn(
								NAV_LINK,
								isActive("/pricing") && "text-foreground"
							)}
							href={routes.pricing}
						>
							Pricing
						</Link>
						{DOCS_URL ? (
							<a className={NAV_LINK} href={DOCS_URL}>
								Docs
							</a>
						) : null}
					</nav>
				</div>
				<div className="flex items-center justify-end gap-2">
					<GithubLink className="hidden sm:inline-flex" stars={githubStars} />
					{session ? <CommandPalette /> : null}
					{session ? <ShortcutsOverview /> : null}
					<ModeToggle />
					<UserMenu />
					{showDeploy ? (
						<Link
							className={cn(
								buttonVariants({ size: "sm" }),
								"hidden rounded-full px-3.5 sm:inline-flex"
							)}
							href={routes.deploy()}
						>
							Deploy
						</Link>
					) : null}
				</div>
			</div>
		</header>
	);
}
