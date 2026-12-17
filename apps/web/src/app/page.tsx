import { OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";
import type { GameDefinition } from "@alchemy/shared/games";
import { GITHUB_URL, TAGLINE } from "@alchemy/shared/github";
import { formatCents, getPlan } from "@alchemy/shared/plans";
import { buttonVariants } from "@alchemy/ui/components/button";
import { cn } from "@alchemy/ui/lib/utils";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { AnatomyFigure } from "@/components/anatomy/anatomy-figure";
import { GameIcon } from "@/components/game-icon";
import { JsonLd } from "@/components/json-ld";
import { Faq } from "@/components/marketing/faq";
import { startingPrice } from "@/components/marketing/game-card";
import { HeroAudience } from "@/components/marketing/hero-audience";
import { DeploySteps, HeroDeploy } from "@/components/marketing/hero-deploy";
import { HomeGames } from "@/components/marketing/home-games";
import { PanelDemo } from "@/components/marketing/panel-demo";
import { PanelScreens } from "@/components/marketing/panel-screens";
import { planPlainLine } from "@/components/marketing/plain-copy";
import { PlanSpecs } from "@/components/marketing/plan-specs";
import {
	DISPLAY_H1,
	DISPLAY_H2,
	Pillar,
	Section,
	SectionHeading,
} from "@/components/marketing/section";
import { OpenRegionsSeed } from "@/components/open-regions-seed";
import { SiteFooter } from "@/components/site-footer";
import {
	AGENT_SETUP_GUIDE,
	agentLinks,
	agentSetupPrompt,
} from "@/lib/agent-onboarding";
import {
	homeFaq,
	homeHeroLine,
	homeSleepPillar,
	pricingTeaser,
} from "@/lib/billing-copy";
import { BRAND } from "@/lib/branding";
import { firstBootText, READY_IN } from "@/lib/copy";
import { formatMemory } from "@/lib/format";
import { gameSearchText } from "@/lib/game-search";
import { loadLivePrices } from "@/lib/live-prices";
import { POPULAR_PLAN_ID, plansOnSale, showsHourly } from "@/lib/plans-view";
import { routes } from "@/lib/routes";
import { homeAppJsonLd } from "@/lib/seo/json-ld";
import { pageMetadata } from "@/lib/seo/metadata";
import { homeSeo } from "@/lib/seo/pages";
import { DOCS_URL, docsHref, SITE_URL } from "@/lib/site";
import { faqJsonLd } from "@/lib/structured-data";

export const metadata: Metadata = pageMetadata(homeSeo());

/** The address shown in the browser bar of the panel demo. */
const PANEL_HOST = SITE_URL ? new URL(SITE_URL).host : "alchemy.titan.tf";

/** The one line the hero copies for an AI agent. */
const AGENT_PROMPT = agentSetupPrompt(BRAND.name, DOCS_URL);

/** Round call-to-action buttons of the marketing pages. */
const CTA = "h-11 rounded-full px-5 text-[15px]";

const DEPLOY_FEATURES = [
	{ href: docsHref("/docs/quickstart"), label: "Quickstart" },
	{ href: docsHref("/docs/games"), label: "Games" },
	{ href: docsHref("/docs/regions"), label: "Regions" },
	{ href: docsHref("/docs/security"), label: "Security" },
] as const;

const PANEL_FEATURES = [
	{ href: docsHref("/docs/panel/console"), label: "Live console" },
	{ href: docsHref("/docs/panel/files"), label: "File manager" },
	{ href: docsHref("/docs/panel/mods"), label: "Mods and plugins" },
	{ href: docsHref("/docs/panel/players"), label: "Players" },
	{
		href: docsHref("/docs/panel/ai-assistant"),
		label: `Ask ${BRAND.name}`,
	},
] as const;

/** The sleep section's billing link: its label follows the billing mode. */
const BILLING_LINK = "Billing";

const SLEEP_FEATURES = [
	{ href: docsHref("/docs/hibernation"), label: "Auto-sleep" },
	{ href: docsHref("/docs/panel/schedules"), label: "Wake on a schedule" },
	{ href: docsHref("/docs/billing"), label: BILLING_LINK },
];

const BACKUP_FEATURES = [
	{ href: docsHref("/docs/panel/backups"), label: "Backups" },
	{ href: docsHref("/docs/panel/schedules"), label: "Schedules" },
	{ href: docsHref("/docs/panel/worlds"), label: "Worlds" },
	{ href: docsHref("/docs/panel/versions"), label: "Versions" },
] as const;

/** One large tile of the games grid: facts on top, name and price below. */
function GameTile({ game }: { game: GameDefinition }) {
	const from = startingPrice(game);
	const plan = getPlan(game.recommendedPlan);
	const facts = [
		["Ready in", firstBootText(game)],
		[
			"Recommended plan",
			plan ? `${plan.name}, ${formatMemory(plan.memoryMb)} memory` : "",
		],
	] as const;
	return (
		<li className="group relative flex min-h-60 flex-col justify-between gap-10 rounded-2xl bg-card p-6 transition-colors hover:bg-[color-mix(in_oklch,var(--card),var(--foreground)_4%)] sm:min-h-64 sm:p-8">
			<div className="flex items-start justify-between gap-6">
				<GameIcon className="size-14" gameId={game.id} />
				<dl className="grid grid-cols-[auto_auto] gap-x-5 gap-y-1 text-sm">
					{facts.map(([label, value]) => (
						<div className="contents" key={label}>
							<dt className="text-muted-foreground">{label}</dt>
							<dd className="text-right tabular-nums">{value}</dd>
						</div>
					))}
				</dl>
			</div>
			<div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
				<div className="min-w-0">
					<h3 className="font-[450] text-2xl tracking-[-0.04em] sm:text-[28px]">
						<Link
							className="outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
							href={routes.game(game.id)}
						>
							{game.name}
						</Link>
					</h3>
					<p className="mt-1.5 max-w-md text-muted-foreground">
						{game.description}
					</p>
				</div>
				<div className="flex shrink-0 flex-row-reverse items-center justify-between gap-2 text-muted-foreground text-sm tabular-nums sm:flex-col sm:items-end">
					<ArrowUpRight className="size-5 opacity-0 transition-opacity group-hover:opacity-100" />
					{from === null ? null : (
						<p>
							From <span className="text-foreground">{formatCents(from)}</span>
							/mo
						</p>
					)}
				</div>
			</div>
		</li>
	);
}

/** Live prices from the API (see `@/lib/live-prices`). */
export const revalidate = 300;

export default async function Home() {
	const { billingMode, openLocations, staticIpOffered } =
		await loadLivePrices();
	// No hourly prices or claims where only monthly plans are sold.
	const hourly = showsHourly(billingMode);
	const faq = homeFaq({ hourly, staticIp: staticIpOffered });
	const sleep = homeSleepPillar(hourly);
	const sleepFeatures = SLEEP_FEATURES.map((feature) =>
		feature.label === BILLING_LINK
			? { ...feature, label: sleep.billingLabel }
			: feature
	);
	const onSale = plansOnSale();
	const teaserPlans = onSale.slice(0, 3);

	return (
		<>
			<OpenRegionsSeed locations={openLocations} />
			<HeroDeploy>
				<a
					className="group mb-5 inline-flex items-center gap-1.5 rounded-sm text-muted-foreground text-sm outline-none transition-colors hover:text-foreground focus-visible:underline"
					href={GITHUB_URL}
					rel="noopener"
					target="_blank"
				>
					Open source on GitHub
					<ArrowUpRight
						aria-hidden="true"
						className="size-3.5 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
					/>
				</a>
				<h1
					className={cn(
						DISPLAY_H1,
						"max-w-[13ch] xl:text-[length:clamp(48px,4.4vw,64px)]"
					)}
				>
					{/* Hyphenated words stay whole: never "Open-" / "source". */}
					{TAGLINE.split(" ").map((word, i) => (
						<span key={word}>
							{i > 0 && " "}
							{word.includes("-") ? (
								<span className="whitespace-nowrap">{word}</span>
							) : (
								word
							)}
						</span>
					))}
				</h1>
				<p className="mt-6 max-w-md text-lg text-muted-foreground leading-snug tracking-[-0.02em] sm:text-xl">
					{homeHeroLine(hourly)}
				</p>
				{AGENT_SETUP_GUIDE && AGENT_PROMPT ? (
					<HeroAudience
						agentLinks={agentLinks(DOCS_URL)}
						guideUrl={AGENT_SETUP_GUIDE}
						humans={
							<div className="flex flex-wrap gap-3">
								<Link
									className={cn(buttonVariants({ size: "lg" }), CTA)}
									href={routes.deploy()}
								>
									Deploy a server
								</Link>
								<Link
									className={cn(
										buttonVariants({ size: "lg", variant: "outline" }),
										CTA
									)}
									href={routes.pricing}
								>
									See pricing
								</Link>
							</div>
						}
						prompt={AGENT_PROMPT}
					/>
				) : (
					<div className="mt-8 flex flex-wrap gap-3">
						<Link
							className={cn(buttonVariants({ size: "lg" }), CTA)}
							href={routes.deploy()}
						>
							Deploy a server
						</Link>
						<Link
							className={cn(
								buttonVariants({ size: "lg", variant: "outline" }),
								CTA
							)}
							href={routes.pricing}
						>
							See pricing
						</Link>
					</div>
				)}
			</HeroDeploy>

			<Pillar
				features={DEPLOY_FEATURES}
				id="deploy"
				lead="Firewall, storage, machine and game"
				rest={`are set up for you, on a machine of its own. Players can join in ${READY_IN}.`}
				title="One click builds the whole server"
			>
				<DeploySteps />
			</Pillar>

			<Pillar
				features={PANEL_FEATURES}
				flip
				id="panel"
				lead="Console, files, players and mods"
				rest="sit in one panel in your browser. Nothing to install."
				title="Run the whole server from one panel"
			>
				<PanelDemo host={PANEL_HOST} />
			</Pillar>

			{/* The real panel, screen by screen. Continues the pillar above. */}
			<Section className="pt-0 sm:pt-0 lg:pt-0" id="screens">
				<p className="mb-8 max-w-2xl text-xl leading-snug tracking-[-0.03em] lg:mb-10 lg:text-2xl">
					That was a replay. These are pictures of the real panel,{" "}
					<span className="text-muted-foreground">
						taken from a running Minecraft server. Pick a screen.
					</span>
				</p>
				<PanelScreens />
			</Section>

			<Pillar
				features={sleepFeatures}
				id="sleep"
				lead="An empty server goes to sleep"
				rest="and keeps its world. Wake it when someone wants to play."
				title={sleep.title}
			>
				<AnatomyFigure id="sleep" />
			</Pillar>

			<Pillar
				features={BACKUP_FEATURES}
				flip
				id="backups"
				lead="Back up before anything risky"
				rest="and on a schedule. Restoring a world takes one click."
				title="A world you cannot lose"
			>
				<AnatomyFigure id="backups" />
			</Pillar>

			{/* Games */}
			<Section id="games">
				<SectionHeading
					description="Each game comes with defaults that work, and every setting stays open to you."
					title="Pick your game"
				/>
				<HomeGames
					items={OFFERED_GAME_LIST.map((game) => ({
						id: game.id,
						search: gameSearchText(game),
						tile: <GameTile game={game} />,
					}))}
				/>
			</Section>

			{/* Pricing teaser */}
			<Section id="pricing">
				<SectionHeading
					description={pricingTeaser(hourly)}
					title="Simple pricing"
				/>
				<ul className="grid gap-3 md:grid-cols-3">
					{teaserPlans.map((plan) => (
						<li className="rounded-2xl bg-card p-6 sm:p-8" key={plan.id}>
							<h3 className="flex items-center gap-2 font-medium text-[15px]">
								{plan.name}
								{plan.id === POPULAR_PLAN_ID ? (
									<span className="rounded-full bg-background px-2 py-0.5 font-medium text-xs">
										Popular
									</span>
								) : null}
							</h3>
							<p className="mt-4 tabular-nums">
								<span className="font-[450] text-5xl tracking-[-0.05em]">
									{formatCents(plan.priceMonthlyCents)}
								</span>
								<span className="ml-1.5 text-muted-foreground text-sm">
									/mo
								</span>
							</p>
							<p className="mt-4 text-muted-foreground">
								{planPlainLine(plan)}
							</p>
						</li>
					))}
				</ul>
				<Link
					className="mt-6 inline-flex items-center gap-1.5 rounded-sm font-medium text-[15px] underline-offset-4 outline-none hover:underline focus-visible:underline"
					href={routes.pricing}
				>
					Compare all {onSale.length} plans
					<ArrowRight className="size-4" />
				</Link>
				<PlanSpecs className="mt-4" plans={teaserPlans} />
			</Section>

			{/* FAQ */}
			<Section
				className="grid grid-cols-1 gap-x-6 gap-y-10 lg:grid-cols-12"
				id="faq"
			>
				<h2 className={cn(DISPLAY_H2, "lg:col-span-4")}>Questions</h2>
				<div className="lg:col-span-8">
					<Faq items={faq} />
				</div>
				<JsonLd data={faqJsonLd(faq)} />
				<JsonLd data={homeAppJsonLd(teaserPlans)} />
			</Section>

			{/* CTA */}
			<Section className="py-28 text-center sm:py-40 lg:py-48">
				<h2 className={DISPLAY_H2}>Your server is one click away</h2>
				<div className="mt-8 flex flex-wrap justify-center gap-3">
					<Link
						className={cn(buttonVariants({ size: "lg" }), CTA)}
						href={routes.deploy()}
					>
						Deploy now
					</Link>
					{DOCS_URL ? (
						<a
							className={cn(
								buttonVariants({ size: "lg", variant: "outline" }),
								CTA
							)}
							href={DOCS_URL}
						>
							Read the docs
						</a>
					) : null}
				</div>
			</Section>

			<SiteFooter />
		</>
	);
}
