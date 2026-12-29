"use client";

import { cn } from "@alchemy/ui/lib/utils";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { useCreditsAvailable } from "@/lib/credits";
import { PRIORITY_SUPPORT_RELEASED } from "@/lib/priority-support";
import { routes } from "@/lib/routes";

const LINKS = [
	{ href: routes.accountSecurity, label: "Security" },
	{ href: routes.accountApiKeys, label: "API keys" },
	{ href: routes.accountSftp, label: "SFTP" },
	{ href: routes.accountWebhook, label: "Webhook" },
	{ href: routes.accountAudit, label: "Audit log" },
	// Account add-ons: priority support only, shown once it is released.
	...(PRIORITY_SUPPORT_RELEASED
		? [{ href: routes.accountAddons, label: "Add-ons" }]
		: []),
	{ href: routes.accountWallet, label: "Credits" },
	{ href: routes.accountPreferences, label: "Preferences" },
	{ href: routes.accountData, label: "Data & deletion" },
];

export function AccountNav() {
	const pathname = usePathname();
	const creditsAvailable = useCreditsAvailable();
	const links = LINKS.filter(
		({ href }) => href !== routes.accountWallet || creditsAvailable
	);
	return (
		<nav aria-label="Account" className="mt-6 md:hidden">
			<ul className="flex gap-4 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
				{links.map(({ href, label }) => {
					const active = pathname === href;
					return (
						<li key={href}>
							<Link
								aria-current={active ? "page" : undefined}
								className={cn(
									"relative flex h-9 items-center whitespace-nowrap text-muted-foreground text-sm outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
									active &&
										"text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-foreground"
								)}
								href={href}
							>
								{label}
							</Link>
						</li>
					);
				})}
			</ul>
		</nav>
	);
}
