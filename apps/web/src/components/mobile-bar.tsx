"use client";

import { GAME_GROUPS } from "@alchemy/shared/game-groups";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
} from "@alchemy/ui/components/sheet";
import { cn } from "@alchemy/ui/lib/utils";
import {
	BookOpen,
	Gamepad2,
	House,
	LayoutGrid,
	type LucideIcon,
	Menu,
	Plus,
	Search,
	Server,
	Tag,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

import { authClient } from "@/lib/auth-client";
import { paletteStore } from "@/lib/command-palette";
import { filterGames } from "@/lib/game-search";
import {
	appBarItems,
	type MobileBarItem,
	type MobileBarMode,
	mobileBarMode,
	publicBarItems,
} from "@/lib/mobile-bar";
import { routes } from "@/lib/routes";
import { DOCS_URL } from "@/lib/site";

import { GameIcon } from "./game-icon";
import { GameSearchField, NoGameMatch } from "./game-search-field";
import {
	BAR_NAV,
	BarItemBody,
	BAR_ITEM as ITEM,
	SHEET_ROW as ROW,
	BOTTOM_SHEET as SHEET,
} from "./mobile-bar-parts";
import { MoreContent } from "./mobile-more-content";

/*
 * The bottom bar that takes the header's place on phones (below `md`, where
 * the header used to fold its links into a menu). Which items it shows is
 * decided in lib/mobile-bar.ts. Everything the header offers stays within
 * reach: the command palette through "Jump to", and the account, support,
 * GitHub, the theme and signing in or out in the "More" sheet.
 *
 * A panel with sections of its own (the operator panel, a server panel)
 * puts its tab bar (panel-tab-bar.tsx) in this bar's place: the bar steps
 * aside while one is on the page.
 *
 * The bar's height is published as `--mobile-bar-height` (see
 * packages/ui/src/styles/globals.css); the page and anything resting on the
 * bottom edge of the window make room with it.
 */

const ICONS: Record<string, LucideIcon> = {
	deploy: Plus,
	docs: BookOpen,
	games: Gamepad2,
	home: House,
	jump: Search,
	more: Menu,
	pricing: Tag,
	servers: Server,
};

type OpenSheet = "games" | "more" | null;

/**
 * What the bar rests on: nothing of its own, no fill and no border. Behind it
 * sits a fixed fade into the page colour, as on jiaweing.com. The page colour
 * is solid behind the icons and labels (64px plus the phone's safe area), so
 * text scrolling under the bar never shows through them, and fades out over
 * the 76px above. While the deploy wizard stacks its own bar on top, it is
 * only as tall as this bar, so it never covers that one.
 */
function BarFade() {
	return (
		<div
			aria-hidden="true"
			className="pointer-events-none fixed inset-x-0 bottom-0 z-39 select-none md:hidden print:hidden [html:has([data-mobile-deploy-bar])_&]:h-(--mobile-bar-height)!"
			data-mobile-bar-fade=""
			style={{
				background:
					"linear-gradient(to top, var(--background) calc(64px + env(safe-area-inset-bottom)), transparent)",
				// globals.css lifts every `fixed bottom-0` above the bar; the fade
				// must stay under it, so its edge is pinned here, where it wins.
				bottom: 0,
				height: "calc(140px + env(safe-area-inset-bottom))",
			}}
		/>
	);
}

function ItemBody({ item }: { item: MobileBarItem }) {
	return (
		<BarItemBody
			active={item.active}
			icon={ICONS[item.id] ?? Menu}
			label={item.label}
		/>
	);
}

/** Width of the centre place that holds the main button. */
const MAIN_SLOT = "4.5rem";

/**
 * The main button: a filled circle raised above the middle of the bar, as the
 * Home button of the bar on jiaweing.com (portfolio-dex,
 * components/MobileBottomNav.tsx). Icon only; the label is for screen
 * readers. While the deploy wizard stacks its own bar on top, it sits inside
 * the bar instead, so it never covers that bar.
 */
function MainButton({ item }: { item: MobileBarItem }) {
	const Icon = ICONS[item.id] ?? Menu;
	return (
		<Link
			aria-current={item.active ? "page" : undefined}
			aria-label={item.label}
			className="absolute top-0 left-1/2 flex size-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-foreground text-background shadow-lg outline-none transition-transform duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-95 [html:has([data-mobile-deploy-bar])_&]:top-1/2"
			href={(item.href ?? routes.home) as Route}
		>
			<Icon aria-hidden className="size-6" strokeWidth={2} />
		</Link>
	);
}

/**
 * The places of the bar. With a main button, it takes a fixed slot in the
 * exact centre and the other items share each half evenly, so it stays
 * centred even when the halves hold a different number of items.
 */
function BarItems({
	items,
	onOpen,
	open,
}: {
	items: MobileBarItem[];
	onOpen: (sheet: OpenSheet) => void;
	open: OpenSheet;
}) {
	const mainIndex = items.findIndex((item) => item.emphasis);
	const main = mainIndex === -1 ? null : items[mainIndex];
	/** How many items share the half of the bar that this item is in. */
	const sideCount = (index: number) =>
		index < mainIndex ? mainIndex : items.length - mainIndex - 1;
	const halfWidth = (count: number) =>
		count > 0 ? `calc((100% - ${MAIN_SLOT}) / ${count * 2})` : undefined;
	return (
		<ul className="mx-auto flex max-w-md px-1">
			{items.map((item, index) => {
				if (main && item.id === main.id) {
					return (
						<li
							className="relative shrink-0"
							key={item.id}
							style={{ width: MAIN_SLOT }}
						>
							<MainButton item={item} />
						</li>
					);
				}
				const count = main === null ? null : sideCount(index);
				return (
					<li
						className={cn(count === null && "flex-1")}
						key={item.id}
						style={count === null ? undefined : { width: halfWidth(count) }}
					>
						<BarItem item={item} onOpen={onOpen} open={open} />
					</li>
				);
			})}
		</ul>
	);
}

function BarItem({
	item,
	onOpen,
	open,
}: {
	item: MobileBarItem;
	onOpen: (sheet: OpenSheet) => void;
	open: OpenSheet;
}) {
	const current = item.active ? ("page" as const) : undefined;
	const onClick = useCallback(() => {
		if (item.id === "jump") {
			paletteStore.setOpen(true);
		} else if (item.id === "games" || item.id === "more") {
			onOpen(item.id);
		}
	}, [item.id, onOpen]);

	if (!item.href) {
		const isSheet = item.id === "games" || item.id === "more";
		return (
			<button
				aria-current={current}
				aria-expanded={isSheet ? open === item.id : undefined}
				aria-haspopup="dialog"
				className={ITEM}
				onClick={onClick}
				type="button"
			>
				<ItemBody item={item} />
			</button>
		);
	}
	// The docs are their own site: a plain link, opened in place.
	if (item.id === "docs") {
		return (
			<a className={ITEM} href={item.href}>
				<ItemBody item={item} />
			</a>
		);
	}
	return (
		<Link aria-current={current} className={ITEM} href={item.href as Route}>
			<ItemBody item={item} />
		</Link>
	);
}

/** Every game once, in menu order, for the search. */
const MENU_GAMES = GAME_GROUPS.flatMap((group) => group.games);

function GameRow({
	game,
	pathname,
}: {
	game: (typeof MENU_GAMES)[number];
	pathname: string;
}) {
	return (
		<Link
			aria-current={pathname === routes.game(game.id) ? "page" : undefined}
			className={ROW}
			href={routes.game(game.id)}
		>
			<GameIcon className="size-6" gameId={game.id} />
			{game.name}
		</Link>
	);
}

function GameMatches({
	matches,
	onClear,
	pathname,
}: {
	matches: readonly (typeof MENU_GAMES)[number][];
	onClear: () => void;
	pathname: string;
}) {
	if (!matches.length) {
		return <NoGameMatch className="mx-2 py-6" onClear={onClear} />;
	}
	return matches.map((game) => (
		<GameRow game={game} key={game.id} pathname={pathname} />
	));
}

/**
 * The games menu of the bar: a search box over the game sections. A search
 * shows one flat list of matches; Enter opens the first.
 */
function GamesSheet({
	onOpenChange,
	open,
}: {
	onOpenChange: (open: boolean) => void;
	open: boolean;
}) {
	const pathname = usePathname();
	const router = useRouter();
	const [query, setQuery] = useState("");
	const searching = query.trim() !== "";
	const matches = useMemo(() => filterGames(MENU_GAMES, query), [query]);
	const onEnter = useCallback(() => {
		const [first] = matches;
		if (first) {
			router.push(routes.game(first.id));
			onOpenChange(false);
		}
	}, [matches, onOpenChange, router]);
	const onClear = useCallback(() => setQuery(""), []);
	return (
		<Sheet onOpenChange={onOpenChange} open={open}>
			<SheetContent className={SHEET} side="bottom">
				<SheetHeader>
					<SheetTitle className="text-[15px]">Games</SheetTitle>
					<GameSearchField
						className="mt-2"
						count={matches.length}
						onChange={setQuery}
						onEnter={onEnter}
						value={query}
					/>
				</SheetHeader>
				<nav aria-label="Games" className="px-2">
					{searching ? (
						<GameMatches
							matches={matches}
							onClear={onClear}
							pathname={pathname}
						/>
					) : (
						<>
							<Link
								aria-current={pathname === routes.games ? "page" : undefined}
								className={ROW}
								href={routes.games}
							>
								<LayoutGrid aria-hidden="true" />
								All games
							</Link>
							{GAME_GROUPS.map((group) => (
								<section aria-label={group.title} key={group.id}>
									<p className="px-2 pt-3 pb-1 text-[13px] text-muted-foreground">
										{group.title}
									</p>
									{group.games.map((game) => (
										<GameRow game={game} key={game.id} pathname={pathname} />
									))}
								</section>
							))}
						</>
					)}
				</nav>
			</SheetContent>
		</Sheet>
	);
}

function MoreSheet({
	githubStars,
	mode,
	onOpenChange,
	open,
}: {
	githubStars: number | null;
	mode: MobileBarMode;
	onOpenChange: (open: boolean) => void;
	open: boolean;
}) {
	return (
		<Sheet onOpenChange={onOpenChange} open={open}>
			<SheetContent className={SHEET} side="bottom">
				<SheetHeader>
					<SheetTitle className="text-[15px]">More</SheetTitle>
					<SheetDescription className="sr-only">
						Account, support and theme.
					</SheetDescription>
				</SheetHeader>
				<MoreContent githubStars={githubStars} mode={mode} />
			</SheetContent>
		</Sheet>
	);
}

export default function MobileBar({
	githubStars = null,
}: {
	/** Star count of the public repository, null when unknown. */
	githubStars?: number | null;
}) {
	const pathname = usePathname();
	const { data: session, isPending } = authClient.useSession();
	const signedIn = isPending ? null : Boolean(session);
	const mode = mobileBarMode(pathname, signedIn);
	const items =
		mode === "app"
			? appBarItems(pathname, { docsUrl: DOCS_URL })
			: publicBarItems(pathname, { signedIn: Boolean(session) });

	const [open, setOpen] = useState<OpenSheet>(null);
	const onGamesChange = useCallback(
		(next: boolean) => setOpen(next ? "games" : null),
		[]
	);
	const onMoreChange = useCallback(
		(next: boolean) => setOpen(next ? "more" : null),
		[]
	);
	// Close the sheet once a link has navigated.
	useEffect(() => {
		if (pathname) {
			setOpen(null);
		}
	}, [pathname]);

	return (
		<>
			<BarFade />
			{/* A panel's tab bar (data-panel-tab-bar) takes this bar's place. */}
			<nav
				aria-label="Main"
				className={cn(BAR_NAV, "[html:has([data-panel-tab-bar])_&]:hidden")}
				data-mobile-bar=""
			>
				<BarItems items={items} onOpen={setOpen} open={open} />
			</nav>
			<GamesSheet onOpenChange={onGamesChange} open={open === "games"} />
			<MoreSheet
				githubStars={githubStars}
				mode={mode}
				onOpenChange={onMoreChange}
				open={open === "more"}
			/>
		</>
	);
}
