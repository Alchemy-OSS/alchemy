import { GAME_LIST } from "@alchemy/shared/games";
import { LEGAL_DOCUMENT_LIST } from "@alchemy/shared/legal";
import Link from "next/link";

import {
	BRAND,
	brandCopyrightHolder,
	brandFooterCredits,
	brandLegalHref,
	brandSupportHref,
} from "@/lib/branding";
import { routes } from "@/lib/routes";
import { DOCS_URL } from "@/lib/site";

import { Logo } from "./logo";
import { StatusLink } from "./status/status-link";

export function SiteFooter() {
	const credits = brandFooterCredits(BRAND);
	return (
		<footer className="border-t">
			<div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:grid-cols-2 sm:px-6 lg:grid-cols-5">
				<div className="space-y-3">
					<Logo />
					<p className="max-w-xs text-muted-foreground text-sm">
						Game servers that deploy in minutes.
					</p>
				</div>
				<FooterColumn title="Games">
					{GAME_LIST.map((game) => (
						<li key={game.id}>
							<Link
								className="hover:text-foreground"
								href={routes.game(game.id)}
							>
								{game.name}
							</Link>
						</li>
					))}
				</FooterColumn>
				<FooterColumn title="Product">
					<li>
						<Link className="hover:text-foreground" href={routes.pricing}>
							Pricing
						</Link>
					</li>
					<li>
						<Link className="hover:text-foreground" href={routes.deploy()}>
							Deploy a server
						</Link>
					</li>
					<li>
						<Link className="hover:text-foreground" href={routes.dashboard}>
							Dashboard
						</Link>
					</li>
				</FooterColumn>
				<FooterColumn title="Resources">
					{DOCS_URL ? (
						<li>
							<a
								className="hover:text-foreground"
								href={DOCS_URL}
								rel="noopener"
								target="_blank"
							>
								Documentation
							</a>
						</li>
					) : null}
					<li>
						<Link
							className="hover:text-foreground"
							href={brandSupportHref(BRAND)}
						>
							Support
						</Link>
					</li>
					<li>
						<StatusLink className="hover:text-foreground" />
					</li>
					<li>
						<a
							className="hover:text-foreground"
							href="https://alchemy.run"
							rel="noopener"
							target="_blank"
						>
							Built with Alchemy
						</a>
					</li>
					<li>
						<a
							className="hover:text-foreground"
							href="https://www.hetzner.com/cloud"
							rel="noopener"
							target="_blank"
						>
							Hetzner Cloud
						</a>
					</li>
					{/* AGPL-3.0: the licence notice and source link stay for every brand. */}
					<li>
						<a
							className="hover:text-foreground"
							href={credits.licence.href}
							rel="noopener"
							target="_blank"
						>
							{credits.licence.label}
						</a>
					</li>
					{credits.poweredBy ? (
						<li>
							<a
								className="hover:text-foreground"
								href={credits.poweredBy.href}
								rel="noopener"
								target="_blank"
							>
								{credits.poweredBy.label}
							</a>
						</li>
					) : null}
				</FooterColumn>
				<FooterColumn title="Legal">
					{LEGAL_DOCUMENT_LIST.map((doc) => (
						<li key={doc.id}>
							<Link
								className="hover:text-foreground"
								href={brandLegalHref(BRAND, doc.id)}
							>
								{doc.title}
							</Link>
						</li>
					))}
				</FooterColumn>
			</div>
			<div className="mx-auto flex max-w-6xl flex-col justify-between gap-2 px-4 pb-10 text-muted-foreground text-xs sm:flex-row sm:px-6">
				<span>
					© {new Date().getFullYear()} {brandCopyrightHolder(BRAND)}
				</span>
				<span className="sm:max-w-xl sm:text-right">
					Minecraft, Counter-Strike 2 and Team Fortress 2 are trademarks of
					their respective owners. Not affiliated. Not an official Minecraft
					product. Not approved by or associated with Mojang or Microsoft.
				</span>
			</div>
		</footer>
	);
}

function FooterColumn({
	title,
	children,
}: {
	title: string;
	children: React.ReactNode;
}) {
	return (
		<div>
			<h3 className="mb-3 font-medium text-sm">{title}</h3>
			<ul className="space-y-2 text-muted-foreground text-sm [&_a]:transition-colors">
				{children}
			</ul>
		</div>
	);
}
