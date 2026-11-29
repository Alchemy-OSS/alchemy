"use client";

import { GAME_LIST, type GameDefinition } from "@alchemy/shared/games";
import { getPlan, type Plan } from "@alchemy/shared/plans";
import { cn } from "@alchemy/ui/lib/utils";
import { Check } from "lucide-react";
import { useCallback, useState } from "react";

import { GameIcon } from "@/components/game-icon";
import { firstBootText } from "@/lib/copy";
import { formatMemory } from "@/lib/format";
import { planNameFor } from "@/lib/plan-names";
import { HeroAnatomy, type HeroParts } from "./hero-anatomy";
import { planMemoryText } from "./plain-copy";
import { SHELL } from "./section";

interface Step {
	detail: string;
	label: string;
	state: string;
}

/** The public game port number, from the catalog. */
function portNumber(game: GameDefinition): number | null {
	const port = game.ports.find((p) => p.name === "game") ?? game.ports[0];
	return port ? port.port : null;
}

/** The public game port ("Port 25565 open for players"), from the catalog. */
function gamePort(game: GameDefinition): string {
	const port = portNumber(game);
	return port ? `Port ${port} open for players` : "";
}

/** What a deploy creates for `game` on its recommended plan, in order. */
function deploySteps(game: GameDefinition, plan: Plan | undefined): Step[] {
	return [
		{ detail: gamePort(game), label: "Firewall", state: "Created" },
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
function heroParts(game: GameDefinition, plan: Plan | undefined): HeroParts {
	const port = portNumber(game);
	return {
		agent: { detail: "Console, files, live stats", label: "Panel" },
		firewall: {
			detail: port ? `Only port ${port} open` : "Closed to strangers",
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

function useGamePick() {
	const [gameId, setGameId] = useState(GAME_LIST[0]?.id ?? "minecraft-java");
	const game = GAME_LIST.find((g) => g.id === gameId) ?? GAME_LIST[0];
	const onPick = useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
		const next = event.currentTarget.value;
		const match = GAME_LIST.find((g) => g.id === next);
		if (match) {
			setGameId(match.id);
		}
	}, []);
	return { game, onPick };
}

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
	const { game, onPick } = useGamePick();
	if (!game) {
		return null;
	}
	const plan = getPlan(game.recommendedPlan);

	return (
		<div
			className={cn(
				SHELL,
				"flex flex-col xl:min-h-[min(100svh_-_3.5rem,60rem)]"
			)}
		>
			<div className="grid flex-1 items-center gap-x-6 gap-y-6 pt-14 pb-10 sm:pt-20 lg:grid-cols-12 xl:py-12">
				<div className="lg:col-span-5 xl:col-span-4">{children}</div>
				<HeroAnatomy
					className="py-6 sm:px-10 sm:py-14 lg:col-span-7 lg:px-0 xl:col-span-8 xl:pr-20 xl:pl-28"
					parts={heroParts(game, plan)}
					replayKey={game.id}
				/>
			</div>

			<div className="border-t py-6 xl:border-t-0 xl:pt-0 xl:pb-10">
				<p className="sr-only" id="hero-games">
					Pick a game to see its server
				</p>
				<ul
					aria-labelledby="hero-games"
					className="grid grid-cols-2 gap-x-6 gap-y-4 lg:flex lg:justify-between"
				>
					{GAME_LIST.map((g) => (
						<li key={g.id}>
							<button
								aria-pressed={g.id === game.id}
								className={cn(
									"flex items-center gap-3 rounded-sm text-left font-medium text-[15px] tracking-[-0.02em] outline-none transition-colors focus-visible:underline lg:text-lg",
									g.id === game.id
										? "text-foreground"
										: "text-muted-foreground hover:text-foreground"
								)}
								onClick={onPick}
								type="button"
								value={g.id}
							>
								<GameIcon
									className={cn(
										"size-7 transition duration-300 lg:size-8",
										g.id !== game.id && "opacity-75"
									)}
									gameId={g.id}
								/>
								{g.name}
							</button>
						</li>
					))}
				</ul>
			</div>
		</div>
	);
}

/**
 * What one click creates, step by step, for a game picked in its header.
 * Used by the "One click builds the whole server" section.
 */
export function DeploySteps() {
	const { game, onPick } = useGamePick();
	if (!game) {
		return null;
	}
	const plan = getPlan(game.recommendedPlan);
	const steps = deploySteps(game, plan);

	return (
		<section
			aria-label={`Example: deploying a ${game.name} server`}
			className="min-w-0 rounded-2xl border bg-card"
		>
			<div className="flex h-14 items-center justify-between gap-4 border-b px-5 text-sm sm:px-6">
				<span className="flex min-w-0 items-center gap-2.5">
					<GameIcon className="size-6" gameId={game.id} />
					<span className="truncate font-medium">{game.name}</span>
				</span>
				<span className="flex shrink-0 items-center gap-1">
					{GAME_LIST.map((g) => (
						<button
							aria-label={`Show ${g.name}`}
							aria-pressed={g.id === game.id}
							className={cn(
								"grid size-8 place-items-center rounded-full outline-none transition focus-visible:ring-2 focus-visible:ring-ring",
								g.id === game.id ? "bg-muted" : "opacity-60 hover:opacity-100"
							)}
							key={g.id}
							onClick={onPick}
							type="button"
							value={g.id}
						>
							<GameIcon className="size-5" gameId={g.id} />
						</button>
					))}
				</span>
			</div>
			<ol className="px-5 py-2 sm:px-6" key={game.id}>
				{steps.map((step, i) => (
					<li
						// Phones put the detail on a line of its own, so it is never cut off.
						className="motion-safe:fade-in motion-safe:slide-in-from-bottom-1 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 border-b py-3.5 text-sm last:border-b-0 motion-safe:animate-in motion-safe:duration-500 sm:flex sm:gap-4"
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
			<div className="flex items-center justify-between gap-4 border-t px-5 py-4 text-sm sm:px-6">
				<span className="text-muted-foreground">
					{plan ? `${planNameFor(plan, game.id)} plan` : "Recommended plan"}
				</span>
				<span className="flex items-center gap-2 font-medium">
					<span className="size-1.5 rounded-full bg-success" />
					Players can join
				</span>
			</div>
		</section>
	);
}
