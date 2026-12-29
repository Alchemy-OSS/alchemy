"use client";

import { GITHUB_URL } from "@alchemy/shared/github";
import { cn } from "@alchemy/ui/lib/utils";
import {
	BookOpen,
	Coins,
	CreditCard,
	FileDown,
	HardDriveUpload,
	House,
	KeyRound,
	LifeBuoy,
	LogIn,
	LogOut,
	ScrollText,
	Server,
	Shield,
	ShieldCheck,
	SlidersHorizontal,
	Tag,
	Webhook,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback } from "react";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";
import { useCreditsAvailable } from "@/lib/credits";
import { type MobileBarMode, signInHref } from "@/lib/mobile-bar";
import { routes } from "@/lib/routes";
import { useSignOut } from "@/lib/sign-out";
import { DOCS_URL } from "@/lib/site";
import { useAccount, useBillingEnabled, useFeatures } from "@/lib/use-billing";

import { GithubMark, StarCount } from "./github-link";
import { SheetDivider as Divider, SHEET_ROW as ROW } from "./mobile-bar-parts";
import { ThemeSwitch } from "./mobile-theme-switch";

/**
 * What the header's account menu, phone menu and theme switch held: the
 * "More" sheet of the app's bar, and the lower part of a panel's "More"
 * sheet. The account rows mirror components/user-menu.tsx; keep the two in
 * step.
 */
export function MoreContent({
	githubStars,
	mode,
}: {
	githubStars: number | null;
	mode: MobileBarMode;
}) {
	const pathname = usePathname();
	const { data: session } = authClient.useSession();
	const billingEnabled = useBillingEnabled();
	const creditsAvailable = useCreditsAvailable();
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

	const signOut = useSignOut();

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
						<Server aria-hidden /> Servers
					</Link>
					{billingEnabled ? (
						<button className={ROW} onClick={openBillingPortal} type="button">
							<CreditCard aria-hidden /> Billing
						</button>
					) : null}
					{creditsAvailable ? (
						<Link
							aria-current={page(routes.accountWallet)}
							className={ROW}
							href={routes.accountWallet}
						>
							<Coins aria-hidden /> Credits
						</Link>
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
					{account.data ? (
						<>
							<Link
								aria-current={page(routes.accountWebhook)}
								className={ROW}
								href={routes.accountWebhook}
							>
								<Webhook aria-hidden /> Webhook
							</Link>
							<Link
								aria-current={page(routes.accountAudit)}
								className={ROW}
								href={routes.accountAudit}
							>
								<ScrollText aria-hidden /> Audit log
							</Link>
							<Link
								aria-current={page(routes.accountPreferences)}
								className={ROW}
								href={routes.accountPreferences}
							>
								<SlidersHorizontal aria-hidden /> Preferences
							</Link>
							<Link
								aria-current={page(routes.accountData)}
								className={ROW}
								href={routes.accountData}
							>
								<FileDown aria-hidden /> Data & deletion
							</Link>
						</>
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
