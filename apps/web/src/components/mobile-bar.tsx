"use client";

import { GAME_LIST } from "@alchemy/shared/games";
import { GITHUB_URL } from "@alchemy/shared/github";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
} from "@alchemy/ui/components/sheet";
import { cn } from "@alchemy/ui/lib/utils";
import { useQueryClient } from "@tanstack/react-query";
import {
	BookOpen,
	CreditCard,
	Gamepad2,
	HardDriveUpload,
	House,
	KeyRound,
	LayoutDashboard,
	LifeBuoy,
	LogIn,
	LogOut,
	type LucideIcon,
	Menu,
	Monitor,
	Moon,
	Plus,
	Search,
	Server,
	Shield,
	ShieldCheck,
	Sun,
	Tag,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";
import { paletteStore } from "@/lib/command-palette";
import {
	appBarItems,
	type MobileBarItem,
	type MobileBarMode,
	mobileBarMode,
	publicBarItems,
	signInHref,
} from "@/lib/mobile-bar";
import { routes } from "@/lib/routes";
import { DOCS_URL } from "@/lib/site";
import { useAccount, useBillingEnabled, useFeatures } from "@/lib/use-billing";

import { GameIcon } from "./game-icon";
import { GithubMark, StarCount } from "./github-link";
import { ProgressiveBlur } from "./progressive-blur";

/*
 * The bottom bar that takes the header's place on phones (below `md`, where
 * the header used to fold its links into a menu). Which items it shows is
 * decided in lib/mobile-bar.ts. Everything the header offers stays within
 * reach: the command palette through "Jump to", and the account, support,
 * GitHub, the theme and signing in or out in the "More" sheet.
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

/** One place in the bar: 56px high and a fifth of the bar wide. */
const ITEM =
	"relative flex h-14 w-full flex-col items-center justify-center gap-0.5 rounded-md text-[11px] text-muted-foreground leading-4 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-expanded:text-foreground aria-[current=page]:font-medium aria-[current=page]:text-foreground";

/** A row of a sheet: 48px high, icon first. */
const ROW =
	"flex min-h-12 w-full items-center gap-3 rounded-md px-2 text-left text-[15px] outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:font-medium [&>svg]:size-5 [&>svg]:shrink-0 [&>svg]:text-muted-foreground";

const SHEET =
	"max-h-[85svh] gap-0 overflow-y-auto rounded-t-xl pb-[max(env(safe-area-inset-bottom),1rem)]";

type OpenSheet = "games" | "more" | null;

/**
 * What the bar rests on: nothing of its own, no fill and no border. Behind it
 * sits the same fixed fade as on jiaweing.com: a 100px strip at the bottom of
 * the window, fading into the page colour, under the icons
 * (components/progressive-blur.tsx, copied from portfolio-dex). It hides
 * while the deploy wizard stacks its own bar on top, so it never covers that.
 */
function BarFade() {
	return (
		<ProgressiveBlur
			backgroundColor="var(--background)"
			className="md:hidden print:hidden [html:has([data-mobile-deploy-bar])_&]:hidden"
			height="100px"
			position="bottom"
			zIndex={39}
		/>
	);
}

/** Icon and label; the current page reads in full colour and a bolder line. */
function ItemBody({ item }: { item: MobileBarItem }) {
	const Icon = ICONS[item.id] ?? Menu;
	return (
		<>
			<span className="flex h-7 w-12 items-center justify-center">
				<Icon
					aria-hidden
					className="size-5"
					strokeWidth={item.active ? 2 : 1.75}
				/>
			</span>
			<span>{item.label}</span>
		</>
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

function GamesSheet({
	onOpenChange,
	open,
}: {
	onOpenChange: (open: boolean) => void;
	open: boolean;
}) {
	const pathname = usePathname();
	return (
		<Sheet onOpenChange={onOpenChange} open={open}>
			<SheetContent className={SHEET} side="bottom">
				<SheetHeader>
					<SheetTitle className="text-[15px]">Games</SheetTitle>
				</SheetHeader>
				<nav aria-label="Games" className="px-2">
					{GAME_LIST.map((game) => (
						<Link
							aria-current={
								pathname === routes.game(game.id) ? "page" : undefined
							}
							className={ROW}
							href={routes.game(game.id)}
							key={game.id}
						>
							<GameIcon className="size-6" gameId={game.id} />
							{game.name}
						</Link>
					))}
				</nav>
			</SheetContent>
		</Sheet>
	);
}

const THEMES = [
	{ icon: Sun, label: "Light", value: "light" },
	{ icon: Moon, label: "Dark", value: "dark" },
	{ icon: Monitor, label: "System", value: "system" },
] as const;

function ThemeOption({
	checked,
	icon: Icon,
	label,
	onSelect,
	value,
}: {
	checked: boolean;
	icon: LucideIcon;
	label: string;
	onSelect: (value: string) => void;
	value: string;
}) {
	const onChange = useCallback(() => onSelect(value), [onSelect, value]);
	return (
		<label className="relative flex-1">
			<input
				checked={checked}
				className="peer sr-only"
				name="mobile-bar-theme"
				onChange={onChange}
				type="radio"
				value={value}
			/>
			<span className="flex h-10 items-center justify-center gap-1.5 rounded-full text-[13px] text-muted-foreground transition-colors peer-checked:bg-background peer-checked:font-medium peer-checked:text-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
				<Icon aria-hidden className="size-4" />
				{label}
			</span>
		</label>
	);
}

/** Light, dark or the phone's own setting; the header's theme switch. */
function ThemeSwitch() {
	const { setTheme, theme } = useTheme();
	return (
		<fieldset className="flex items-center gap-3 px-2 py-1">
			<legend className="sr-only">Theme</legend>
			<div className="flex flex-1 rounded-full bg-muted p-1">
				{THEMES.map((option) => (
					<ThemeOption
						checked={(theme ?? "system") === option.value}
						icon={option.icon}
						key={option.value}
						label={option.label}
						onSelect={setTheme}
						value={option.value}
					/>
				))}
			</div>
		</fieldset>
	);
}

function Divider() {
	return <div className="mx-2 my-2 border-t" />;
}

/**
 * What the header's account menu, phone menu and theme switch held. The
 * account rows mirror components/user-menu.tsx; keep the two in step.
 */
function MoreContent({
	githubStars,
	mode,
}: {
	githubStars: number | null;
	mode: MobileBarMode;
}) {
	const router = useRouter();
	const pathname = usePathname();
	const queryClient = useQueryClient();
	const { data: session } = authClient.useSession();
	const billingEnabled = useBillingEnabled();
	const account = useAccount(Boolean(session));
	const features = useFeatures();
	const signIn = signInHref(pathname);
	const page = (href: string) => (pathname === href ? "page" : undefined);

	const openBillingPortal = useCallback(async () => {
		try {
			const { error } = await authClient.customer.portal();
			if (error) {
				toast.error(error.message ?? "Could not open the billing portal");
			}
		} catch {
			toast.error("Could not open the billing portal");
		}
	}, []);

	const signOut = useCallback(() => {
		authClient.signOut({
			fetchOptions: {
				onSuccess: () => {
					queryClient.clear();
					router.push(routes.home);
				},
			},
		});
	}, [queryClient, router]);

	return (
		<div className="px-2">
			{session ? (
				<>
					<div className="px-2 pb-1">
						<p className="truncate font-medium text-[15px]">
							{session.user.name}
						</p>
						<p className="truncate text-[13px] text-muted-foreground">
							{session.user.email}
						</p>
					</div>
					<Divider />
					<Link
						aria-current={page(routes.dashboard)}
						className={ROW}
						href={routes.dashboard}
					>
						<LayoutDashboard aria-hidden /> Dashboard
					</Link>
					{billingEnabled ? (
						<button className={ROW} onClick={openBillingPortal} type="button">
							<CreditCard aria-hidden /> Billing
						</button>
					) : null}
					{account.data ? (
						<>
							<Link
								aria-current={page(routes.accountSecurity)}
								className={ROW}
								href={routes.accountSecurity}
							>
								<ShieldCheck aria-hidden /> Security
							</Link>
							<Link
								aria-current={page(routes.accountApiKeys)}
								className={ROW}
								href={routes.accountApiKeys}
							>
								<KeyRound aria-hidden /> API keys
							</Link>
						</>
					) : null}
					{account.data && features.sftp ? (
						<Link
							aria-current={page(routes.accountSftp)}
							className={ROW}
							href={routes.accountSftp}
						>
							<HardDriveUpload aria-hidden /> SFTP
						</Link>
					) : null}
					{account.data?.isAdmin ? (
						<Link
							aria-current={page(routes.admin)}
							className={ROW}
							href={routes.admin}
						>
							<Shield aria-hidden /> Operator
						</Link>
					) : null}
					<Divider />
				</>
			) : null}
			{!session && signIn ? (
				<Link className={ROW} href={signIn as Route}>
					<LogIn aria-hidden /> Sign in
				</Link>
			) : null}
			{mode === "app" ? (
				<>
					<Link className={ROW} href={routes.home}>
						<House aria-hidden /> Home
					</Link>
					<Link className={ROW} href={routes.pricing}>
						<Tag aria-hidden /> Pricing
					</Link>
				</>
			) : null}
			{mode === "public" && DOCS_URL ? (
				<a className={ROW} href={DOCS_URL}>
					<BookOpen aria-hidden /> Docs
				</a>
			) : null}
			<Link
				aria-current={page(routes.support)}
				className={ROW}
				href={routes.support}
			>
				<LifeBuoy aria-hidden /> Support
			</Link>
			<a
				className={cn(ROW, "group")}
				href={GITHUB_URL}
				rel="noopener"
				target="_blank"
			>
				<GithubMark className="size-5 shrink-0 text-foreground" />
				<span className="flex-1">GitHub</span>
				<span className="text-[13px] text-muted-foreground">
					<StarCount stars={githubStars} />
				</span>
			</a>
			<Divider />
			<ThemeSwitch />
			{session ? (
				<>
					<Divider />
					<button
						className={cn(ROW, "text-destructive [&>svg]:text-destructive")}
						onClick={signOut}
						type="button"
					>
						<LogOut aria-hidden /> Sign out
					</button>
				</>
			) : null}
		</div>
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
			<nav
				aria-label="Main"
				className="fixed inset-x-0 bottom-0 z-40 pb-[env(safe-area-inset-bottom)] md:hidden print:hidden"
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
