"use client";

import type {
	AdminServerProviderOptions,
	AdminServerSize,
} from "@alchemy/shared/admin-servers";
import type { GameDefinition } from "@alchemy/shared/games";
import { cn } from "@alchemy/ui/lib/utils";
import { Cloud } from "lucide-react";

import { ChoiceCard } from "@/components/choice-card";
import { GameIcon } from "@/components/game-icon";
import {
	providerSummary,
	sizePlanText,
	sizeSpecText,
	sizeUnfitReason,
} from "@/lib/admin-servers";
import { formatMemory } from "@/lib/format";
import { PICKER_GAMES } from "@/lib/game-catalog";

/** A titled group of choice cards; the error replaces the hint once shown. */
function PickerGroup({
	title,
	hint,
	error,
	columns = "sm:grid-cols-2",
	children,
}: {
	title: string;
	hint: string;
	error?: string | undefined;
	columns?: string;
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
			hint="Azure runs on the startup credit; Hetzner on the admin project."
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
					<span className="font-medium text-sm">{region.label}</span>
					<span className="mt-1 font-mono text-[12px] text-muted-foreground">
						{region.id}
					</span>
				</ChoiceCard>
			))}
		</PickerGroup>
	);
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
						<span className="font-medium font-mono text-[13px]">{size.id}</span>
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

export function GamePicker({
	selected,
	error,
	onSelect,
}: {
	selected: string | null;
	error?: string | undefined;
	onSelect: (id: string) => void;
}) {
	return (
		<PickerGroup
			error={error}
			hint="Sizes too small for the game are set aside."
			title="Game"
		>
			{PICKER_GAMES.map((game) => (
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
			))}
		</PickerGroup>
	);
}
