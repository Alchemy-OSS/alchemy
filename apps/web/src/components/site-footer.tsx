import { isUpstreamBrand } from "@alchemy/shared/branding";
import { COMPANY } from "@alchemy/shared/company";
import { GAME_GROUPS } from "@alchemy/shared/game-groups";
import { GITHUB_URL, LICENSE_NAME, TAGLINE } from "@alchemy/shared/github";
import { LEGAL_DOCUMENT_LIST } from "@alchemy/shared/legal";
import { buttonVariants } from "@alchemy/ui/components/button";
import { cn } from "@alchemy/ui/lib/utils";
import { Heart } from "lucide-react";
import Link from "next/link";

import {
	BRAND,
	brandCopyrightHolder,
	brandFooterCredits,
	brandLegalHref,
	brandSupportHref,
} from "@/lib/branding";
import { getGithubStars } from "@/lib/github-stars";
import { routes } from "@/lib/routes";
import { DOCS_URL, docsHref } from "@/lib/site";

import {
	BackToTop,
	FooterAccountLink,
	FooterNav,
	type FooterNavColumn,
} from "./footer-parts";
import { GithubMark, StarCount } from "./github-link";
import { BAR_SHELL } from "./marketing/section";
import { ModeToggle } from "./mode-toggle";
import { StatusLink } from "./status/status-link";

/*
 * The footer of ryuhq.com, A Major's other product, rebuilt for Alchemy: a
 * lead row with the tagline and the calls to action, link columns that fold
 * into disclosure rows on phones, then a bottom bar with the legal links, the
 * display controls and the company line. The docs carry the same one
 * (apps/fumadocs/src/components/site/site-footer.tsx). Keep the two in step.
 */

/** Short labels for the legal row, in the order ryuhq.com lists them. */
const LEGAL_ORDER = ["privacy", "terms", "refunds", "acceptable-use"];
const LEGAL_LABELS: Record<string, string> = {
	"acceptable-use": "Acceptable use",
	privacy: "Privacy",
	refunds: "Refunds",
	terms: "Terms",
};

const LEGAL_LINKS = LEGAL_DOCUMENT_LIST.toSorted(
	(a, b) => LEGAL_ORDER.indexOf(a.id) - LEGAL_ORDER.indexOf(b.id)
);

const DOCS_LINKS = [
	["Documentation", ""],
	["Quickstart", "/docs/quickstart"],
	["Server panel", "/docs/panel"],
	["API", "/docs/api"],
	["Self-hosting", "/docs/self-hosting"],
] as const;

const UNDERLINE_LINK =
	"underline-offset-4 transition-colors hover:text-foreground hover:underline";

const LEAD_LINK = cn(
	UNDERLINE_LINK,
	"inline-flex min-h-10 items-center sm:min-h-0"
);

/** The link columns: the game sections, then product, docs and open source. */
function footerColumns(
	credits: ReturnType<typeof brandFooterCredits>
): FooterNavColumn[] {
	const columns: FooterNavColumn[] = GAME_GROUPS.map((group) => ({
		id: group.id,
		links: group.games.map((game) => (
			<li key={game.id}>
				<Link href={routes.game(game.id)}>{game.name}</Link>
			</li>
		)),
		title: group.longTitle,
	}));
	columns.push({
		id: "product",
		links: (
			<>
				<li>
					<Link href={routes.games}>All games</Link>
				</li>
				<li>
					<Link href={routes.pricing}>Pricing</Link>
				</li>
				<li>
					<Link href={routes.deploy()}>Deploy a server</Link>
				</li>
				<li>
					<Link href={routes.dashboard}>Servers</Link>
				</li>
				{isUpstreamBrand(BRAND) ? (
					<li>
						<Link href={routes.brand}>Brand kit</Link>
					</li>
				) : null}
			</>
		),
		title: "Product",
	});
	if (DOCS_URL) {
		columns.push({
			id: "docs",
			links: DOCS_LINKS.map(([label, path]) => (
				<li key={label}>
					<a href={docsHref(path) ?? undefined}>{label}</a>
				</li>
			)),
			title: "Docs",
		});
	}
	columns.push({
		id: "open-source",
		links: (
			<>
				<li>
					<a href={credits.licence.href} rel="noopener" target="_blank">
						Source code
					</a>
				</li>
				<li>
					<a
						href={`${GITHUB_URL}/blob/main/LICENSE`}
						rel="noopener"
						target="_blank"
					>
						{LICENSE_NAME} license
					</a>
				</li>
				<li>
					<a href="https://alchemy.run" rel="noopener" target="_blank">
						Built with Alchemy
					</a>
				</li>
				<li>
					<a
						href="https://www.hetzner.com/cloud"
						rel="noopener"
						target="_blank"
					>
						Hetzner Cloud
					</a>
				</li>
				{credits.poweredBy ? (
					<li>
						<a href={credits.poweredBy.href} rel="noopener" target="_blank">
							{credits.poweredBy.label}
						</a>
					</li>
				) : null}
			</>
		),
		title: "Open source",
	});
	return columns;
}

export async function SiteFooter() {
	const stars = await getGithubStars();
	const credits = brandFooterCredits(BRAND);
	return (
		<footer className="pt-16 pb-20 md:pt-24 md:pb-24">
			<div className={BAR_SHELL}>
				{/* Lead: what Alchemy is, where to get help, where to start. */}
				<div className="grid gap-8 pb-10 md:pb-12 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end lg:gap-16">
					<div className="flex flex-col gap-5">
						<p className="max-w-md text-balance font-medium text-2xl tracking-[-0.03em] md:text-3xl">
							{TAGLINE}
						</p>
						<ul className="flex flex-wrap items-center gap-x-5 gap-y-1 text-muted-foreground text-sm">
							<li>
								<Link className={LEAD_LINK} href={brandSupportHref(BRAND)}>
									Support
								</Link>
							</li>
							<li>
								<StatusLink className={LEAD_LINK} />
							</li>
						</ul>
					</div>
					<ul className="flex flex-wrap items-center gap-2 lg:justify-end">
						<li>
							<Link
								className={cn(buttonVariants(), "rounded-full px-4")}
								href={routes.deploy()}
							>
								Deploy a server
							</Link>
						</li>
						<li>
							<Link
								className={cn(
									buttonVariants({ variant: "outline" }),
									"rounded-full px-4"
								)}
								href={routes.pricing}
							>
								Pricing
							</Link>
						</li>
						<li>
							<FooterAccountLink
								className={cn(
									buttonVariants({ variant: "outline" }),
									"rounded-full px-4"
								)}
							/>
						</li>
					</ul>
				</div>

				<nav aria-label="Footer">
					<FooterNav
						className="grid md:grid-cols-3 md:gap-x-8 md:gap-y-10 md:py-16 xl:grid-cols-4"
						columns={footerColumns(credits)}
					/>
				</nav>

				{/* Bottom bar. Row 1: legal links and display controls. Row 2: the
				    company and the repository. Row 3: the trademark notice. */}
				<div className="flex flex-col gap-6 text-muted-foreground text-sm md:pt-8">
					<div className="flex flex-col-reverse items-start justify-between gap-4 sm:flex-row sm:items-center">
						<nav
							aria-label="Legal"
							className="flex flex-wrap items-center gap-x-6 gap-y-2"
						>
							{LEGAL_LINKS.map((doc) => (
								<Link
									className="inline-flex min-h-10 items-center transition-colors hover:text-foreground sm:min-h-0"
									href={brandLegalHref(BRAND, doc.id)}
									key={doc.id}
								>
									{LEGAL_LABELS[doc.id] ?? doc.title}
								</Link>
							))}
						</nav>
						<div className="flex items-center gap-2 [&>button]:size-10 [&>button]:rounded-full [&>button]:bg-secondary sm:[&>button]:size-8">
							<ModeToggle />
							<BackToTop />
						</div>
					</div>

					<div className="flex flex-col items-start justify-between gap-3 text-xs sm:flex-row sm:items-center">
						<p>
							© {new Date().getFullYear()}{" "}
							{BRAND.legalCompanyName
								? brandCopyrightHolder(BRAND)
								: COMPANY.legalName}
							{BRAND.legalCompanyName ? null : (
								<span className="hidden md:inline">
									{" "}
									· {COMPANY.country} · UEN {COMPANY.uen}
								</span>
							)}
						</p>
						<div className="flex flex-wrap items-center gap-x-4 gap-y-2">
							<a
								aria-label="Alchemy on GitHub"
								className="group inline-flex items-center gap-2 transition-colors hover:text-foreground max-sm:min-h-10"
								href={GITHUB_URL}
								rel="noopener"
								target="_blank"
							>
								<GithubMark className="size-4" />
								<StarCount stars={stars} />
							</a>
							<span className="inline-flex items-center gap-1">
								Designed with
								<Heart
									aria-label="love"
									className="size-3 fill-red-400 text-red-400 dark:fill-red-400/90 dark:text-red-400/90"
									role="img"
								/>
								by
								<a
									className={UNDERLINE_LINK}
									href={COMPANY.url}
									rel="noopener"
									target="_blank"
								>
									{COMPANY.shortName}
								</a>
							</span>
						</div>
					</div>

					<p className="max-w-3xl text-xs">
						Game names and logos are trademarks of their respective owners. Not
						affiliated with any game publisher. Not an official Minecraft
						product. Not approved by or associated with Mojang or Microsoft.
					</p>
				</div>
			</div>
		</footer>
	);
}
