import type { GameId } from "@alchemy/shared/games";
import { cn } from "@alchemy/ui/lib/utils";
import {
	BoxIcon,
	CrosshairIcon,
	type LucideIcon,
	PickaxeIcon,
	SwordsIcon,
} from "lucide-react";
import Image, { type StaticImageData } from "next/image";

import cs2Logo from "@/assets/games/cs2.png";
import minecraftBedrockLogo from "@/assets/games/minecraft-bedrock.png";
import minecraftJavaLogo from "@/assets/games/minecraft-java.png";
import tf2Logo from "@/assets/games/tf2.png";

interface GameArt {
	/** Legacy two-stop gradient colors (kept for API compatibility). */
	from: string;
	/** Neutral line glyph that stands in for the game's identity. */
	glyph: LucideIcon;
	/** Legacy short code (kept for API compatibility; not rendered). */
	monogram: string;
	to: string;
}

export const GAME_ART: Record<GameId, GameArt> = {
	cs2: { from: "#f59e0b", glyph: CrosshairIcon, monogram: "CS", to: "#b45309" },
	"minecraft-bedrock": {
		from: "#2dd4bf",
		glyph: BoxIcon,
		monogram: "MB",
		to: "#0e7490",
	},
	"minecraft-java": {
		from: "#4ade80",
		glyph: PickaxeIcon,
		monogram: "MC",
		to: "#15803d",
	},
	tf2: { from: "#f97316", glyph: SwordsIcon, monogram: "TF", to: "#991b1b" },
};

/**
 * Background for a game banner. The design is monochrome, so this is a
 * neutral hairline wash regardless of game (kept for API compatibility).
 */
export function gameGradient(_gameId: GameId, angle = 135): string {
	return `linear-gradient(${angle}deg, color-mix(in oklch, var(--foreground) 6%, transparent), transparent)`;
}

/**
 * The publisher's own icon for each game (256px PNG in `src/assets/games`).
 * A game without an entry falls back to its line glyph, so a new game works
 * before its icon is added. See `src/assets/games/README.md` for sources.
 */
export const GAME_LOGOS: Partial<Record<GameId, StaticImageData>> = {
	cs2: cs2Logo,
	"minecraft-bedrock": minecraftBedrockLogo,
	"minecraft-java": minecraftJavaLogo,
	tf2: tf2Logo,
};

/**
 * Icon of a game: its real logo in a rounded square, or a neutral line
 * glyph when there is no logo yet. `className` sizes the box (defaults to
 * size-5). Decorative: always render the game's name next to it.
 */
export function GameIcon({
	gameId,
	className,
}: {
	gameId: GameId;
	className?: string;
}) {
	const logo = GAME_LOGOS[gameId];
	if (logo) {
		return (
			<span
				aria-hidden
				className={cn(
					"inline-flex size-5 shrink-0 overflow-hidden rounded-[22%]",
					className
				)}
				data-slot="game-icon"
			>
				<Image
					alt=""
					className="size-full object-cover"
					draggable={false}
					sizes="64px"
					src={logo}
					unoptimized
				/>
			</span>
		);
	}
	const Glyph = GAME_ART[gameId].glyph;
	return (
		<span
			aria-hidden
			className={cn(
				"inline-flex size-5 shrink-0 items-center justify-center text-muted-foreground",
				className
			)}
			data-slot="game-icon"
		>
			<Glyph className="size-[60%] min-h-3.5 min-w-3.5" strokeWidth={1.5} />
		</span>
	);
}
