import { HOSTED_GAME_LIST } from "@alchemy/shared/game-templates";
import { type GameVariable, getGame } from "@alchemy/shared/games";
import { optionLabel } from "@alchemy/shared/option-labels";
import {
	formatCents,
	planSupportsGame,
	SELLABLE_PLAN_LIST,
} from "@alchemy/shared/plans";
import { buttonVariants } from "@alchemy/ui/components/button";
import { cn } from "@alchemy/ui/lib/utils";
import { ArrowRight, ChevronDown, Lock } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BetaBadge } from "@/components/beta-badge";
import { GameIcon } from "@/components/game-icon";
import { JsonLd } from "@/components/json-ld";
import { Faq } from "@/components/marketing/faq";
import { GAME_THEMES } from "@/components/marketing/game-theme";
import { planPlainLine } from "@/components/marketing/plain-copy";
import { PlanSpecs } from "@/components/marketing/plan-specs";
import { DISPLAY_H1, Section, SHELL } from "@/components/marketing/section";
import { Breadcrumbs } from "@/components/seo/breadcrumbs";
import { OtherGames } from "@/components/seo/other-games";
import { SiteFooter } from "@/components/site-footer";
import { firstBootText } from "@/lib/copy";
import { formatMemory, formatRate } from "@/lib/format";
import { BETA_GAME_NOTE, showsBetaBadge } from "@/lib/game-catalog";
import { loadLivePrices } from "@/lib/live-prices";
import { withoutJavaCardVariables } from "@/lib/panel/java-runtime";
import { isRecommendedPlan } from "@/lib/plans-view";
import { routes } from "@/lib/routes";
import { gameFaq } from "@/lib/seo/faq";
import { faqPageJsonLd, gameBreadcrumbs, gameJsonLd } from "@/lib/seo/json-ld";
import { gameDocsPath } from "@/lib/seo/links";
import { pageMetadata } from "@/lib/seo/metadata";
import { gameSeo } from "@/lib/seo/pages";
import { docsHref, SITE_URL } from "@/lib/site";

export const dynamicParams = false;

export function generateStaticParams() {
	return HOSTED_GAME_LIST.map((game) => ({ gameId: game.id }));
}

export async function generateMetadata({
	params,
}: {
	params: Promise<{ gameId: string }>;
}): Promise<Metadata> {
	const game = getGame((await params).gameId);
	if (!game) {
		return {};
	}
	return pageMetadata(gameSeo(game));
}

/** Sentence-case label for an option or default value ("PAPER" → "Paper"). */
function humanize(value: string): string {
	if (value !== value.toUpperCase()) {
		return value;
	}
	const lower = value.toLowerCase().replaceAll("_", " ");
	return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function variablePreview(variable: GameVariable): string {
	if (variable.type === "secret") {
		return "Secret";
	}
	if (variable.type === "boolean") {
		return variable.default === "true" ? "On by default" : "Off by default";
	}
	// Coded options (Steam regions) show the default's name, not every code.
	if (variable.optionLabels) {
		return optionLabel(variable, variable.default);
	}
	if (variable.options) {
		return variable.options
			.map((option) => {
				const label = humanize(option);
				return label.charAt(0).toUpperCase() + label.slice(1);
			})
			.join(", ");
	}
	return variable.default ? humanize(variable.default) : "Not set";
}

/** Live prices from the API (see `@/lib/live-prices`). */
export const revalidate = 300;

export default async function GamePage({
	params,
}: {
	params: Promise<{ gameId: string }>;
}) {
	await loadLivePrices();
	const game = getGame((await params).gameId);
	if (!game) {
		notFound();
	}
	const plans = SELLABLE_PLAN_LIST.filter((plan) =>
		planSupportsGame(plan, game)
	);
	// The recommended plan first, then the other compatible plans by price.
	const featured = [
		...plans.filter((plan) => isRecommendedPlan(plan, game)),
		...plans.filter((plan) => !isRecommendedPlan(plan, game)),
	];
	const from = plans.length
		? Math.min(...plans.map((p) => p.priceMonthlyCents))
		: null;

	const theme = GAME_THEMES[game.id];
	const faq = gameFaq(game);
	const docs = docsHref(gameDocsPath(game));
	const deploy = (
		<div className="mt-8 flex flex-wrap items-center gap-4">
			<Link
				className={cn(
					buttonVariants({ size: "lg" }),
					"game-button h-11 rounded-full px-5 text-[15px]"
				)}
				href={routes.deploy({ game: game.id })}
			>
				Deploy {game.shortName} server
			</Link>
			{from === null ? null : (
				<span className="text-muted-foreground text-sm tabular-nums">
					From <span className="text-foreground">{formatCents(from)}</span>
					/mo
				</span>
			)}
		</div>
	);
	const intro = (
		<>
			<Breadcrumbs className="mb-8" crumbs={gameBreadcrumbs(game)} />
			<GameIcon className="mb-8 size-16 sm:size-20" gameId={game.id} />
			<BetaBadge className="mb-4" game={game} />
			<h1 className={cn(DISPLAY_H1, "game-display max-w-[20ch]")}>
				{game.name} servers, online in {firstBootText(game)}
			</h1>
			{showsBetaBadge(game) ? (
				<p className="mt-4 max-w-2xl text-muted-foreground text-sm">
					{BETA_GAME_NOTE}
				</p>
			) : null}
			<p className="mt-5 max-w-2xl text-base text-muted-foreground sm:text-lg">
				{game.description}
			</p>
			{deploy}
		</>
	);

	return (
		<>
			{/* A themed game recolours the whole page: see game-theme.css. */}
			<div
				className={theme?.fontClass}
				data-game-theme={theme ? game.id : undefined}
			>
				{theme ? (
					<div className="game-hero">
						{theme.scene()}
						<div className={cn(SHELL, "game-hero-copy pt-12 sm:pt-20")}>
							{intro}
						</div>
					</div>
				) : (
					<div>
						<div className={cn(SHELL, "py-16 sm:py-24 lg:py-28")}>{intro}</div>
					</div>
				)}

				{/* Opening "Show technical details" also shows each setting's technical name. */}
				<Section className="group/tech grid gap-12 py-12 sm:py-16 lg:grid-cols-3">
					<div className="min-w-0 space-y-12 lg:col-span-2">
						<div>
							{theme ? (
								<span aria-hidden className="game-rule mb-5 block w-24" />
							) : null}
							<h2 className="game-display font-semibold text-xl tracking-[-0.02em]">
								Settings
							</h2>
							<p className="mt-1 text-muted-foreground text-sm">
								Set them when you deploy. Change them any time from the panel.
							</p>
							<ul className="mt-4 divide-y divide-background overflow-hidden rounded-xl bg-card *:px-4">
								{withoutJavaCardVariables(game.variables).map((variable) => (
									<li
										className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
										key={variable.key}
									>
										<div className="min-w-0">
											<p className="flex items-center gap-2 font-medium text-sm">
												{variable.type === "secret" ? (
													<Lock className="size-3.5 text-muted-foreground" />
												) : null}
												{variable.label}
											</p>
											<span className="hidden text-muted-foreground text-xs group-has-[details[open]]/tech:block">
												{variable.key}
											</span>
										</div>
										<p className="text-muted-foreground text-sm sm:max-w-72 sm:truncate sm:text-right">
											{variablePreview(variable)}
										</p>
									</li>
								))}
							</ul>
						</div>

						<div>
							{theme ? (
								<span aria-hidden className="game-rule mb-5 block w-24" />
							) : null}
							<h2 className="game-display font-semibold text-xl tracking-[-0.02em]">
								Every file is yours
							</h2>
							<p className="mt-1 text-muted-foreground text-sm">
								Open, edit, upload or delete any file on your server from the
								file manager in the panel, or over SFTP.
								{game.configFiles.length > 0
									? " The main settings files are a click away:"
									: null}
							</p>
							{game.configFiles.length > 0 ? (
								<ul className="mt-4 divide-y divide-background overflow-hidden rounded-xl bg-card *:px-4">
									{game.configFiles.map((file) => (
										<li
											className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-sm"
											key={file.path}
										>
											{file.label}
											<span className="break-all text-muted-foreground text-xs">
												{file.path}
											</span>
										</li>
									))}
								</ul>
							) : null}
						</div>
					</div>

					<aside className="space-y-10 lg:sticky lg:top-20 lg:self-start">
						<div>
							<h2 className="font-medium text-sm">
								Plans for {game.shortName}
							</h2>
							<ul className="mt-3 divide-y divide-background overflow-hidden rounded-xl bg-card *:px-4">
								{featured.map((plan) => (
									<li key={plan.id}>
										<Link
											className="flex items-center justify-between gap-4 py-3 text-sm transition-colors hover:text-foreground"
											href={routes.deploy({ game: game.id, plan: plan.id })}
										>
											<span>
												<span className="font-medium">{plan.name}</span>
												{isRecommendedPlan(plan, game) ? (
													<span className="text-muted-foreground">
														{" "}
														· Recommended
													</span>
												) : null}
												<span className="block text-[13px] text-muted-foreground">
													{planPlainLine(plan)}
												</span>
											</span>
											<span className="text-right tabular-nums">
												{formatCents(plan.priceMonthlyCents)}
												<span className="block text-[13px] text-muted-foreground">
													or {formatRate(plan.priceHourlyCents)}/h
												</span>
											</span>
										</Link>
									</li>
								))}
							</ul>
							<Link
								className="mt-3 inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
								href={routes.pricing}
							>
								Compare all plans <ArrowRight className="size-3.5" />
							</Link>
							<PlanSpecs className="mt-2" plans={featured} />
						</div>

						<div>
							<h2 className="font-medium text-sm">
								What {game.shortName} needs
							</h2>
							<dl className="mt-3 divide-y divide-background overflow-hidden rounded-xl bg-card text-sm *:px-4">
								<div className="flex justify-between gap-4 py-2.5">
									<dt className="text-muted-foreground">Memory</dt>
									<dd className="tabular-nums">
										at least {formatMemory(game.minMemoryMb)}
									</dd>
								</div>
								<div className="flex justify-between gap-4 py-2.5">
									<dt className="text-muted-foreground">Space for the game</dt>
									<dd className="tabular-nums">
										about {game.installSizeGb} GB
									</dd>
								</div>
							</dl>
							{docs ? (
								<a
									className="mt-3 flex text-[13px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
									href={docs}
								>
									{game.shortName} setup guide in the docs
								</a>
							) : null}
							<details className="group/details mt-3 [&_summary::-webkit-details-marker]:hidden">
								<summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-sm text-[13px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:underline">
									<span className="group-open/details:hidden">
										Show technical details
									</span>
									<span className="hidden group-open/details:inline">
										Hide technical details
									</span>
									<ChevronDown
										aria-hidden
										className="size-3.5 transition-transform duration-200 group-open/details:rotate-180"
									/>
								</summary>
								<dl className="mt-3 rounded-xl bg-card px-4 text-sm">
									<div className="flex justify-between gap-4 py-2.5">
										<dt className="text-muted-foreground">Ports</dt>
										<dd className="text-right text-xs tabular-nums leading-5">
											{game.ports.map((port) => (
												<span
													className="block"
													key={`${port.name}-${port.protocol}`}
												>
													{port.port}/{port.protocol.toLowerCase()} {port.name}
													{port.public ? "" : " (private)"}
												</span>
											))}
										</dd>
									</div>
								</dl>
								<p className="mt-3 text-[13px] text-muted-foreground">
									Each setting in the list now shows its technical name.
								</p>
								{game.docsUrl ? (
									<a
										className="mt-2 inline-flex text-[13px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
										href={game.docsUrl}
										rel="noopener"
										target="_blank"
									>
										Documentation of the server software
									</a>
								) : null}
							</details>
						</div>
					</aside>
				</Section>

				<Section className="pt-0 sm:pt-0 lg:pt-0" id="faq">
					<h2 className="game-display mb-6 font-semibold text-xl tracking-[-0.02em]">
						{game.name} server hosting questions
					</h2>
					<Faq items={faq} />
				</Section>

				{theme ? (
					<div className="game-outro">
						{theme.scene()}
						<div className={cn(SHELL, "game-hero-copy pt-14 sm:pt-20")}>
							<h2 className="game-display max-w-[18ch] font-[450] text-[32px] leading-[1.04] tracking-[-0.045em] sm:text-[44px]">
								Start your {game.shortName} server
							</h2>
							<p className="mt-3 max-w-xl text-muted-foreground sm:text-lg">
								Pick a plan, press deploy, and send your friends the address.
							</p>
							{deploy}
						</div>
					</div>
				) : null}
			</div>
			<OtherGames game={game} />
			<JsonLd
				data={gameJsonLd({
					game,
					plans: SELLABLE_PLAN_LIST,
					siteUrl: SITE_URL,
				})}
			/>
			<JsonLd data={faqPageJsonLd(faq)} />
			<SiteFooter />
		</>
	);
}
