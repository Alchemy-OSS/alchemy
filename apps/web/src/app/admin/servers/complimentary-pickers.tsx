"use client";

import type {
	AdminServerProviderOptions,
	AdminServerSize,
} from "@alchemy/shared/admin-servers";
import type { GameDefinition } from "@alchemy/shared/games";
import { LOCATIONS, LocationIdSchema } from "@alchemy/shared/locations";
import { cn } from "@alchemy/ui/lib/utils";
import { Cloud } from "lucide-react";
import { useCallback, useMemo, useState } from "react";

import { ChoiceCard } from "@/components/choice-card";
import { GameIcon } from "@/components/game-icon";
import { GameSearchField, NoGameMatch } from "@/components/game-search-field";
import { LocationFlag } from "@/components/location-flag";
import {
	providerSummary,
	sizePlanText,
	sizeSpecText,
	sizeUnfitReason,
} from "@/lib/admin-servers";
import { formatMemory } from "@/lib/format";
import { PICKER_GAMES } from "@/lib/game-catalog";
import { filterGames } from "@/lib/game-search";

/** A titled group of choice cards; the error replaces the hint once shown. */
function PickerGroup({
	title,
	hint,
	error,
	columns = "sm:grid-cols-2",
	top,
	children,
}: {
	title: string;
	hint: string;
	error?: string | undefined;
	columns?: string;
	/** Above the cards, such as a search box. */
	top?: React.ReactNode;
	children: React.ReactNode;
}) {
	return (
		<fieldset className="min-w-0">
			<legend className="mb-3 w-full">
				<span className="block font-medium text-sm">{title}</span>
				<span
					className={cn(
						"mt-0.5 block text-[13px]",
						error ? "text-destructive" : "text-muted-foreground"
					)}
				>
					{error ?? hint}
				</span>
			</legend>
			{top}
			<div className={cn("grid gap-2", columns)}>{children}</div>
		</fieldset>
	);
}

export function ProviderPicker({
	providers,
	selected,
	error,
	onSelect,
}: {
	providers: AdminServerProviderOptions[];
	selected: string | null;
	error?: string | undefined;
	onSelect: (id: string) => void;
}) {
	return (
		<PickerGroup
			error={error}
			hint={
				providers.some((provider) => provider.id === "hetzner")
					? "Azure runs on the startup credit; Hetzner on the admin project."
					: "Azure runs on the startup credit."
			}
			title="Cloud"
		>
			{providers.map((provider) => (
				<ChoiceCard
					checked={selected === provider.id}
					key={provider.id}
					name="provider"
					onSelect={onSelect}
					value={provider.id}
				>
					<span className="flex items-center gap-2 font-medium text-sm">
						<Cloud aria-hidden className="size-4 text-muted-foreground" />
						{provider.label}
					</span>
					<span className="mt-1 text-[13px] text-muted-foreground tabular-nums">
						{providerSummary(provider)}
					</span>
				</ChoiceCard>
			))}
		</PickerGroup>
	);
}

export function RegionPicker({
	provider,
	selected,
	error,
	onSelect,
}: {
	provider: AdminServerProviderOptions;
	selected: string | null;
	error?: string | undefined;
	onSelect: (id: string) => void;
}) {
	return (
		<PickerGroup
			columns="sm:grid-cols-2 xl:grid-cols-3"
			error={error}
			hint={`Where ${provider.label} has a size in stock right now.`}
			title="Region"
		>
			{provider.regions.map((region) => (
				<ChoiceCard
					checked={selected === region.id}
					key={region.id}
					name="region"
					onSelect={onSelect}
					value={region.id}
				>
					<span className="flex items-center gap-1.5 font-medium text-sm">
						<RegionFlag region={region.id} />
						{region.label}
					</span>
					<span className="mt-1 text-[12px] text-muted-foreground">
						{region.id}
					</span>
				</ChoiceCard>
			))}
		</PickerGroup>
	);
}

/** The country flag of a region the site knows; nothing for others. */
function RegionFlag({ region }: { region: string }) {
	const id = LocationIdSchema.safeParse(region);
	return id.success ? <LocationFlag location={LOCATIONS[id.data]} /> : null;
}

export function SizePicker({
	sizes,
	game,
	selected,
	error,
	onSelect,
}: {
	sizes: AdminServerSize[];
	game: GameDefinition | undefined;
	selected: string | null;
	error?: string | undefined;
	onSelect: (id: string) => void;
}) {
	return (
		<PickerGroup
			error={error}
			hint="The server gets the memory split of the largest plan that fits."
			title="Size"
		>
			{sizes.map((size) => {
				const unfit = sizeUnfitReason(size, game);
				return (
					<ChoiceCard
						checked={selected === size.id}
						disabled={unfit !== null}
						disabledReason={unfit}
						key={size.id}
						name="size"
						onSelect={onSelect}
						value={size.id}
					>
						<span className="font-medium text-[13px]">{size.id}</span>
						<span className="mt-1 text-[13px] tabular-nums">
							{sizeSpecText(size)}
						</span>
						<span className="mt-0.5 text-[13px] text-muted-foreground">
							{sizePlanText(size)}
						</span>
					</ChoiceCard>
				);
			})}
		</PickerGroup>
	);
}

/** Every game, behind a search box: Enter picks the first match. */
export function GamePicker({
	selected,
	error,
	onSelect,
}: {
	selected: string | null;
	error?: string | undefined;
	onSelect: (id: string) => void;
}) {
	const [query, setQuery] = useState("");
	const shown = useMemo(() => filterGames(PICKER_GAMES, query), [query]);
	const chosen = PICKER_GAMES.find((game) => game.id === selected);
	const onEnter = useCallback(() => {
		const [first] = shown;
		if (first) {
			onSelect(first.id);
		}
	}, [onSelect, shown]);
	const onClear = useCallback(() => setQuery(""), []);
	return (
		<PickerGroup
			error={error}
			hint="Sizes too small for the game are set aside."
			title="Game"
			top={
				<div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
					<GameSearchField
						className="sm:w-72"
						count={shown.length}
						onChange={setQuery}
						onEnter={onEnter}
						value={query}
					/>
					{chosen && !shown.includes(chosen) ? (
						<p className="text-[13px] text-muted-foreground">
							Chosen: <span className="text-foreground">{chosen.name}</span>
						</p>
					) : null}
				</div>
			}
		>
			{shown.length ? (
				shown.map((game) => (
					<ChoiceCard
						checked={selected === game.id}
						key={game.id}
						name="game"
						onSelect={onSelect}
						value={game.id}
					>
						<span className="flex items-center gap-2 font-medium text-sm">
							<GameIcon
								className="size-5 shrink-0 text-muted-foreground"
								gameId={game.id}
							/>
							{game.name}
						</span>
						<span className="mt-1 text-[13px] text-muted-foreground tabular-nums">
							Needs {formatMemory(game.minMemoryMb)} memory
						</span>
					</ChoiceCard>
				))
			) : (
				<NoGameMatch className="sm:col-span-full" onClear={onClear} />
			)}
		</PickerGroup>
	);
}
