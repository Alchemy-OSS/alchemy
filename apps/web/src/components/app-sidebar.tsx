"use client";

import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@alchemy/ui/components/dropdown-menu";
import {
	Blocks,
	BookOpen,
	ChevronsUpDown,
	Coins,
	CreditCard,
	FileDown,
	Gift,
	HardDriveUpload,
	House,
	KeyRound,
	LifeBuoy,
	LogOut,
	type LucideIcon,
	Monitor,
	Moon,
	Plus,
	ScrollText,
	Server,
	ServerCog,
	ShieldCheck,
	SlidersHorizontal,
	Sun,
	Tag,
	Webhook,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTheme } from "next-themes";
import { useCallback } from "react";
import { toast } from "sonner";

import { useComplimentaryOptions } from "@/lib/admin-servers";
import { authClient } from "@/lib/auth-client";
import { useCreditsAvailable } from "@/lib/credits";
import { PRIORITY_SUPPORT_RELEASED } from "@/lib/priority-support";
import { routes } from "@/lib/routes";
import { useSignOut } from "@/lib/sign-out";
import { DOCS_URL } from "@/lib/site";
import { useAccount, useBillingEnabled, useFeatures } from "@/lib/use-billing";
import { useHydrated } from "@/lib/use-hydrated";

import { PaletteTrigger } from "./command-palette";
import { Logo } from "./logo";

/*
 * The signed-in app's navigation from `md` up, after Vercel's new dashboard,
 * Pocketsflow and Kinde: a quiet column on the left with search at the top,
 * the work in the middle in small groups, and the account at the bottom. It
 * takes the header's place inside the app (see header.tsx); phones keep the
 * bottom bar. The page makes room through `--app-sidebar-width`
 * (packages/ui/src/styles/globals.css).
 */

const ITEM =
	"flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-[13.5px] text-muted-foreground outline-none transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-muted aria-[current=page]:font-medium aria-[current=page]:text-foreground [&>svg]:size-4 [&>svg]:shrink-0";

function NavLink({
	active,
	external,
	href,
	icon: Icon,
	label,
}: {
	active?: boolean;
	external?: boolean;
	href: string;
	icon: LucideIcon;
	label: string;
}) {
	if (external) {
		return (
			<a className={ITEM} href={href}>
				<Icon aria-hidden />
				{label}
			</a>
		);
	}
	return (
		<Link
			aria-current={active ? "page" : undefined}
			className={ITEM}
			href={href as Route}
		>
			<Icon aria-hidden />
			{label}
		</Link>
	);
}

function Group({
	children,
	title,
}: {
	children: React.ReactNode;
	title?: string;
}) {
	return (
		<div className="mt-5 first:mt-0">
			{title ? (
				<p className="mb-1 px-2.5 text-[12px] text-muted-foreground/80">
					{title}
				</p>
			) : null}
			<ul className="space-y-px">{children}</ul>
		</div>
	);
}

const THEMES = [
	{ icon: Sun, label: "Light", value: "light" },
	{ icon: Moon, label: "Dark", value: "dark" },
	{ icon: Monitor, label: "System", value: "system" },
] as const;

function ThemeItem({
	checked,
	onSelect,
	option: { icon: Icon, label, value },
}: {
	checked: boolean;
	onSelect: (value: string) => void;
	option: (typeof THEMES)[number];
}) {
	const select = useCallback(() => onSelect(value), [onSelect, value]);
	return (
		<DropdownMenuItem aria-checked={checked} onClick={select}>
			<Icon />
			<span className="flex-1">{label}</span>
			{checked ? (
				<span className="size-1.5 rounded-full bg-foreground" />
			) : null}
		</DropdownMenuItem>
	);
}

/** Name and email at the foot of the column; opens the account menu. */
function AccountButton() {
	const { data: session } = authClient.useSession();
	const { setTheme, theme } = useTheme();
	const hydrated = useHydrated();

	const signOut = useSignOut();

	if (!(hydrated && session)) {
		return null;
	}
	const initials =
		session.user.name
			.split(" ")
			.map((part) => part[0])
			.join("")
			.slice(0, 2)
			.toUpperCase() || "?";

	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				render={
					<button
						aria-label="Account menu"
						className="flex w-full items-center gap-2.5 rounded-md p-1.5 text-left outline-none transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring"
						type="button"
					/>
				}
			>
				<span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted font-medium text-[11px]">
					{initials}
				</span>
				<span className="min-w-0 flex-1">
					<span className="block truncate font-medium text-[13px]">
						{session.user.name}
					</span>
					<span className="block truncate text-[12px] text-muted-foreground">
						{session.user.email}
					</span>
				</span>
				<ChevronsUpDown
					aria-hidden
					className="size-3.5 shrink-0 text-muted-foreground"
				/>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" className="w-56" side="top">
				<DropdownMenuGroup>
					<DropdownMenuLabel>Theme</DropdownMenuLabel>
					{THEMES.map((option) => (
						<ThemeItem
							checked={(theme ?? "system") === option.value}
							key={option.value}
							onSelect={setTheme}
							option={option}
						/>
					))}
				</DropdownMenuGroup>
				<DropdownMenuSeparator />
				<DropdownMenuGroup>
					<DropdownMenuItem render={<Link href={routes.home} />}>
						<House /> Home page
					</DropdownMenuItem>
					<DropdownMenuItem render={<Link href={routes.pricing} />}>
						<Tag /> Pricing
					</DropdownMenuItem>
				</DropdownMenuGroup>
				<DropdownMenuSeparator />
				<DropdownMenuItem onClick={signOut} variant="destructive">
					<LogOut /> Sign out
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

export function AppSidebar() {
	const pathname = usePathname();
	const { data: session } = authClient.useSession();
	const billingEnabled = useBillingEnabled();
	const creditsAvailable = useCreditsAvailable();
	const { data: account } = useAccount(Boolean(session));
	// This column's code comes late, so the account can be known before it.
	const shownAccount = useHydrated() ? account : undefined;
	const features = useFeatures();
	const complimentary = useComplimentaryOptions();
	const at = (href: string) =>
		pathname === href || pathname.startsWith(`${href}/`);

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

	return (
		<aside
			aria-label="App"
			className="fixed inset-y-0 left-0 z-40 flex w-[var(--app-sidebar-width,15rem)] flex-col bg-sidebar px-3 pt-4 pb-3 max-md:hidden print:hidden"
			data-app-sidebar=""
		>
			<Link
				aria-label="Alchemy home"
				className="mb-4 flex h-8 items-center rounded-md px-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
				href={routes.home}
			>
				<Logo />
			</Link>
			<PaletteTrigger className="mb-5 h-8 w-full justify-start rounded-md pl-2.5 md:w-full [&>*:last-child]:ml-auto" />

			<nav aria-label="Main" className="min-h-0 flex-1 overflow-y-auto">
				<Group>
					<li>
						<NavLink
							active={at("/dashboard") || at("/servers")}
							href={routes.dashboard}
							icon={Server}
							label="Servers"
						/>
					</li>
					<li>
						<NavLink
							active={at("/deploy")}
							href={routes.deploy()}
							icon={Plus}
							label="New server"
						/>
					</li>
				</Group>

				{shownAccount ? (
					<Group title="Account">
						{billingEnabled ? (
							<li>
								<button
									className={ITEM}
									onClick={openBillingPortal}
									type="button"
								>
									<CreditCard aria-hidden />
									Billing
								</button>
							</li>
						) : null}
						{creditsAvailable ? (
							<li>
								<NavLink
									active={at(routes.accountWallet)}
									href={routes.accountWallet}
									icon={Coins}
									label="Credits"
								/>
							</li>
						) : null}
						<li>
							<NavLink
								active={at(routes.accountSecurity)}
								href={routes.accountSecurity}
								icon={ShieldCheck}
								label="Security"
							/>
						</li>
						<li>
							<NavLink
								active={at(routes.accountApiKeys)}
								href={routes.accountApiKeys}
								icon={KeyRound}
								label="API keys"
							/>
						</li>
						{features.sftp ? (
							<li>
								<NavLink
									active={at(routes.accountSftp)}
									href={routes.accountSftp}
									icon={HardDriveUpload}
									label="SFTP"
								/>
							</li>
						) : null}
						<li>
							<NavLink
								active={at(routes.accountWebhook)}
								href={routes.accountWebhook}
								icon={Webhook}
								label="Webhook"
							/>
						</li>
						<li>
							<NavLink
								active={at(routes.accountAudit)}
								href={routes.accountAudit}
								icon={ScrollText}
								label="Audit log"
							/>
						</li>
						{PRIORITY_SUPPORT_RELEASED ? (
							<li>
								<NavLink
									active={at(routes.accountAddons)}
									href={routes.accountAddons}
									icon={Blocks}
									label="Add-ons"
								/>
							</li>
						) : null}
						<li>
							<NavLink
								active={at(routes.accountPreferences)}
								href={routes.accountPreferences}
								icon={SlidersHorizontal}
								label="Preferences"
							/>
						</li>
						<li>
							<NavLink
								active={at(routes.accountData)}
								href={routes.accountData}
								icon={FileDown}
								label="Data & deletion"
							/>
						</li>
					</Group>
				) : null}

				{shownAccount?.isAdmin ? (
					<Group title="Operator">
						<li>
							<NavLink
								active={pathname === routes.admin}
								href={routes.admin}
								icon={ServerCog}
								label="Fleet"
							/>
						</li>
						<li>
							<NavLink
								active={at(routes.adminPrices)}
								href={routes.adminPrices}
								icon={Tag}
								label="Prices"
							/>
						</li>
						{complimentary.offered ? (
							<li>
								<NavLink
									active={at(routes.adminServers)}
									href={routes.adminServers}
									icon={Gift}
									label="Complimentary server"
								/>
							</li>
						) : null}
					</Group>
				) : null}

				<Group title="Help">
					{DOCS_URL ? (
						<li>
							<NavLink external href={DOCS_URL} icon={BookOpen} label="Docs" />
						</li>
					) : null}
					<li>
						<NavLink
							active={at(routes.support)}
							href={routes.support}
							icon={LifeBuoy}
							label="Support"
						/>
					</li>
				</Group>
			</nav>

			<div className="mt-3 pt-3">
				<AccountButton />
			</div>
		</aside>
	);
}
