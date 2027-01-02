"use client";

import type { GameId } from "@alchemy/shared/games";
import { OFFERED_GAMES, type OfferedGame } from "@alchemy/shared/offered-games";
import { getPlan, type Plan } from "@alchemy/shared/plans";
import { withArticle } from "@alchemy/shared/words";
import { BAR, SlideFrame, SlideMark } from "@alchemy/ui/components/tab-slide";
import { useTabSlide } from "@alchemy/ui/hooks/use-tab-slide";
import { cn } from "@alchemy/ui/lib/utils";
import { Check } from "lucide-react";
import { useCallback, useState } from "react";

import { GameIcon } from "@/components/game-icon";
import { firstBootText } from "@/lib/copy";
import { formatMemory } from "@/lib/format";
import { useAfterLoad } from "@/lib/use-after-load";
import { HeroAnatomy, type HeroParts } from "./hero-anatomy";
import { planMemoryText } from "./plain-copy";
import { SHELL } from "./section";

interface Step {
	detail: string;
	label: string;
	state: string;
}

/** What a deploy creates for `game` on its recommended plan, in order. */
function deploySteps(game: OfferedGame, plan: Plan | undefined): Step[] {
	return [
		{
			detail: `Port ${game.port} open for players`,
			label: "Firewall",
			state: "Created",
		},
		{
			detail: plan ? `${plan.volumeGb} GB, kept while asleep` : "",
			label: "Storage",
			state: "Created",
		},
		{
			detail: plan ? planMemoryText(plan) : "",
			label: "Machine",
			state: "Running",
		},
		{
			detail: "Console, files and live stats",
			label: "Panel",
			state: "Connected",
		},
		{ detail: game.name, label: "Game", state: "Ready" },
	];
}

/** The labels of the hero's anatomy drawing for `game`. */
function heroParts(game: OfferedGame, plan: Plan | undefined): HeroParts {
	return {
		agent: { detail: "Console, files, live stats", label: "Panel" },
		firewall: {
			detail: `Only port ${game.port} open`,
			label: "Firewall",
		},
		game: { detail: game.name, label: "Game" },
		machine: {
			detail: plan
				? `${formatMemory(plan.memoryMb)} memory, yours alone`
				: "Yours alone",
			label: "Machine",
		},
		player: { detail: `Joins in ${firstBootText(game)}`, label: "Players" },
		volume: {
			detail: plan
				? `${plan.volumeGb} GB, kept while asleep`
				: "Kept while asleep",
			label: "World disk",
		},
	};
}

const FIRST_GAME = OFFERED_GAMES[0]?.id ?? "minecraft-java";

/** Hands the game of the button that was clicked to `pick`. */
function useGameClick(pick: (id: GameId) => void) {
	return useCallback(
		(event: React.MouseEvent<HTMLButtonElement>) => {
			const next = event.currentTarget.value;
			const match = OFFERED_GAMES.find((g) => g.id === next);
			if (match) {
				pick(match.id);
			}
		},
		[pick]
	);
}

/**
 * Games in a sideways row before the page has loaded: more than the widest
 * screen shows. The rest follow right after (see `useAfterLoad`).
 */
const FIRST_GAMES = 24;

/** Stagger between rows of the deploy animation. */
const STEP_MS = 140;

/**
 * The landing hero: headline on the left, an exploded anatomy drawing of one
 * server beside it, and the game catalog along the bottom edge. Picking a
 * game rebuilds the drawing and relabels it with that game's real port,
 * storage and memory.
 */
export function HeroDeploy({
	children,
}: {
	/** Headline and calls to action. */
	children: React.ReactNode;
}) {
	const [gameId, setGameId] = useState<GameId>(FIRST_GAME);
	const onPick = useGameClick(setGameId);
	const game = OFFERED_GAMES.find((g) => g.id === gameId);
	if (!game) {
		return null;
	}
	const plan = getPlan(game.recommendedPlan);

	return (
		<div
			className={cn(SHELL, "flex flex-col xl:min-h-[min(100svh_-_4rem,60rem)]")}
		>
			{/* The drawing's labels sit outside its box, so it needs side room:
			    stacked under the headline up to xl, side by side from xl. */}
			<div className="grid flex-1 items-center gap-x-6 gap-y-6 pt-14 pb-10 sm:pt-20 xl:grid-cols-12 xl:py-12">
				<div className="xl:col-span-4">{children}</div>
				<HeroAnatomy
					className="py-6 sm:px-10 sm:py-14 md:pt-20 md:pr-16 md:pl-32 lg:mx-auto lg:w-full lg:max-w-240 xl:col-span-8 xl:mx-0 xl:max-w-none xl:pt-14 xl:pr-20 xl:pl-28"
					parts={heroParts(game, plan)}
					replayKey={game.id}
				/>
			</div>

			<div className="py-6 xl:pt-0 xl:pb-10">
				<p className="sr-only" id="hero-games">
					Pick a game to see its server
				</p>
				<GameStrip current={game.id} onPick={onPick} />
			</div>
		</div>
	);
}

/** Space between games in the strip, also after the last one of each copy. */
const STRIP_GAP = "gap-x-10 pr-10 sm:gap-x-14 sm:pr-14";

/**
 * Seconds one game takes to pass a point of the strip. A loop lasts this
 * times the number of games, so the strip keeps one calm speed however many
 * games it holds: about 35 px a second on a desktop, a little less on a
 * phone, where the row is smaller.
 */
const STRIP_SECONDS_PER_GAME = 6.5;

const STRIP_LOOP_SECONDS = OFFERED_GAMES.length * STRIP_SECONDS_PER_GAME;

/** One loop of the strip, as the time `animate-marquee` reads. */
const STRIP_LOOP = {
	"--marquee-duration": `${STRIP_LOOP_SECONDS}s`,
} as React.CSSProperties;

/**
 * Every game as one row that scrolls sideways forever, like the logo strip on
 * ryuhq.com. Hovering or focusing it stops the scroll so a game can be
 * picked; with reduced motion it stands still and scrolls by hand instead.
 */
function GameStrip({
	current,
	onPick,
}: {
	current: GameId;
	onPick: (event: React.MouseEvent<HTMLButtonElement>) => void;
}) {
	const loaded = useAfterLoad();
	const games = loaded ? OFFERED_GAMES : OFFERED_GAMES.slice(0, FIRST_GAMES);
	const items = (copy: boolean) =>
		games.map((g) => (
			<li className="shrink-0" key={g.id}>
				<button
					aria-pressed={g.id === current}
					className={cn(
						"flex items-center gap-3 whitespace-nowrap rounded-sm font-medium text-[15px] tracking-[-0.02em] outline-none transition-colors focus-visible:underline lg:text-lg",
						g.id === current
							? "text-foreground"
							: "text-muted-foreground hover:text-foreground"
					)}
					onClick={onPick}
					tabIndex={copy ? -1 : undefined}
					type="button"
					value={g.id}
				>
					<GameIcon
						className={cn(
							"size-7 transition duration-300 lg:size-8",
							g.id !== current && "opacity-75"
						)}
						gameId={g.id}
					/>
					{g.name}
				</button>
			</li>
		));

	return (
		<div className="group overflow-hidden py-1 [mask-image:linear-gradient(to_right,transparent,black_6%,black_94%,transparent)] motion-reduce:overflow-x-auto">
			<div
				className={cn(
					"flex w-max",
					// The loop needs the whole row and its copy, so it starts with them.
					loaded &&
						"animate-marquee motion-reduce:animate-none group-focus-within:[animation-play-state:paused] group-hover:[animation-play-state:paused]"
				)}
				style={STRIP_LOOP}
			>
				<ul
					aria-labelledby="hero-games"
					className={cn("flex shrink-0 items-center", STRIP_GAP)}
				>
					{items(false)}
				</ul>
				{/* The second copy only closes the loop: hidden from screen readers and the keyboard. */}
				{loaded ? (
					<ul
						aria-hidden
						className={cn(
							"flex shrink-0 items-center motion-reduce:hidden",
							STRIP_GAP
						)}
						inert
					>
						{items(true)}
					</ul>
				) : null}
			</div>
		</div>
	);
}

/** The steps of a deploy of `game`, and the plan they run on. */
function GameSteps({ game }: { game: OfferedGame }) {
	const plan = getPlan(game.recommendedPlan);
	return (
		<>
			<ol className="px-5 py-2 sm:px-6">
				{deploySteps(game, plan).map((step, i) => (
					<li
						// Phones put the detail on a line of its own, so it is never cut
						// off. They slide from game to game, so the steps stand still.
						className="md:motion-safe:fade-in md:motion-safe:slide-in-from-bottom-1 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 py-3.5 text-sm sm:flex sm:gap-4 md:motion-safe:animate-in md:motion-safe:duration-500"
						key={step.label}
						style={{
							animationDelay: `${i * STEP_MS}ms`,
							animationFillMode: "backwards",
						}}
					>
						<span className="font-medium sm:w-20 sm:shrink-0">
							{step.label}
						</span>
						<span className="col-span-2 row-start-2 min-w-0 text-muted-foreground tabular-nums sm:flex-1 sm:truncate">
							{step.detail}
						</span>
						<span className="col-start-2 row-start-1 flex shrink-0 items-center gap-1.5 text-muted-foreground">
							<Check className="size-3.5 text-success" />
							{step.state}
						</span>
					</li>
				))}
			</ol>
			<div className="flex items-center justify-between gap-4 px-5 py-4 text-sm sm:px-6">
				<span className="text-muted-foreground">
					{plan ? `${plan.name} plan` : "Recommended plan"}
				</span>
				<span className="flex items-center gap-2 font-medium">
					<span className="size-1.5 rounded-full bg-success" />
					Players can join
				</span>
			</div>
		</>
	);
}

/**
 * What one click creates, step by step, for a game picked in its header.
 * Used by the "One click builds the whole server" section.
 */
export function DeploySteps() {
	const [gameId, setGameId] = useState<GameId>(FIRST_GAME);
	const slide = useTabSlide({ onTab: setGameId, tab: gameId });
	const onPick = useGameClick(slide.to);
	const loaded = useAfterLoad();
	const game = OFFERED_GAMES.find((g) => g.id === gameId);
	if (!game) {
		return null;
	}
	const games = loaded ? OFFERED_GAMES : OFFERED_GAMES.slice(0, FIRST_GAMES);

	return (
		<section
			aria-label={`Example: deploying ${withArticle(game.name)} server`}
			className="min-w-0 rounded-2xl bg-card"
		>
			<div className="flex h-14 items-center justify-between gap-4 px-5 text-sm sm:px-6">
				<span className="flex min-w-0 max-w-[45%] shrink-0 items-center gap-2.5 sm:max-w-none">
					<GameIcon className="size-6" gameId={game.id} />
					<span className="truncate font-medium">{game.name}</span>
				</span>
				{/* Twelve games do not fit a phone: the row scrolls sideways there, fading at its end. */}
				<span
					className={cn(
						BAR,
						"-mr-1 flex min-w-0 items-center gap-1 overflow-x-auto p-1 [scrollbar-width:none] max-sm:[mask-image:linear-gradient(to_right,black_80%,transparent)]"
					)}
				>
					{games.map((g) => (
						<button
							aria-label={`Show ${g.name}`}
							aria-pressed={g.id === game.id}
							className={cn(
								"grid size-8 shrink-0 place-items-center rounded-full outline-none transition focus-visible:ring-2 focus-visible:ring-ring max-md:transition-none",
								g.id === game.id
									? "bg-background in-data-sliding:bg-transparent dark:bg-foreground/15 dark:in-data-sliding:bg-transparent"
									: "opacity-60 hover:opacity-100"
							)}
							data-tab={g.id}
							key={g.id}
							onClick={onPick}
							type="button"
							value={g.id}
						>
							<GameIcon className="size-5" gameId={g.id} />
						</button>
					))}
					<SlideMark
						className="top-1 h-8 rounded-full bg-background dark:bg-foreground/15"
						ref={slide.mark}
					/>
				</span>
			</div>
			<SlideFrame gutter="none" ref={slide.frame}>
				{OFFERED_GAMES.filter((g) => slide.shows(g.id)).map((g) => (
					<div data-pane={g.id} key={g.id}>
						<GameSteps game={g} />
					</div>
				))}
			</SlideFrame>
		</section>
	);
}
