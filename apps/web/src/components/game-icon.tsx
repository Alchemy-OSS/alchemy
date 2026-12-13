import type { CoreGameId, GameId } from "@alchemy/shared/games";
import { cn } from "@alchemy/ui/lib/utils";
import {
	AxeIcon,
	BiohazardIcon,
	BoxIcon,
	CrosshairIcon,
	FactoryIcon,
	Gamepad2Icon,
	type LucideIcon,
	PawPrintIcon,
	PickaxeIcon,
	SailboatIcon,
	ShovelIcon,
	SkullIcon,
	SwordIcon,
	SwordsIcon,
	WrenchIcon,
} from "lucide-react";
import Image, { type StaticImageData } from "next/image";

import coreKeeperLogo from "@/assets/games/core-keeper.png";
import cs2Logo from "@/assets/games/cs2.png";
import cs16Logo from "@/assets/games/cs16.png";
import gmodLogo from "@/assets/games/gmod.png";
import l4d2Logo from "@/assets/games/l4d2.png";
import minecraftBedrockLogo from "@/assets/games/minecraft-bedrock.png";
import minecraftJavaLogo from "@/assets/games/minecraft-java.png";
import palworldLogo from "@/assets/games/palworld.png";
import projectZomboidLogo from "@/assets/games/project-zomboid.png";
import rustLogo from "@/assets/games/rust.png";
import satisfactoryLogo from "@/assets/games/satisfactory.png";
import terrariaLogo from "@/assets/games/terraria.png";
import tf2Logo from "@/assets/games/tf2.png";
import valheimLogo from "@/assets/games/valheim.png";

interface GameArt {
	/** Legacy two-stop gradient colors (kept for API compatibility). */
	from: string;
	/** Neutral line glyph that stands in for the game's identity. */
	glyph: LucideIcon;
	/** Legacy short code (kept for API compatibility; not rendered). */
	monogram: string;
	to: string;
}

/** Art of the core games; a template game uses {@link TEMPLATE_GAME_ART}. */
export const GAME_ART: Partial<Record<GameId, GameArt>> = {
	cs2: { from: "#f59e0b", glyph: CrosshairIcon, monogram: "CS", to: "#b45309" },
	gmod: { from: "#60a5fa", glyph: WrenchIcon, monogram: "GM", to: "#1d4ed8" },
	l4d2: {
		from: "#a3a3a3",
		glyph: BiohazardIcon,
		monogram: "L4",
		to: "#404040",
	},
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
	palworld: {
		from: "#38bdf8",
		glyph: PawPrintIcon,
		monogram: "PW",
		to: "#0369a1",
	},
	"project-zomboid": {
		from: "#a3a3a3",
		glyph: SkullIcon,
		monogram: "PZ",
		to: "#404040",
	},
	rust: { from: "#f97316", glyph: AxeIcon, monogram: "RU", to: "#9a3412" },
	satisfactory: {
		from: "#fb923c",
		glyph: FactoryIcon,
		monogram: "SF",
		to: "#c2410c",
	},
	terraria: {
		from: "#4ade80",
		glyph: ShovelIcon,
		monogram: "TR",
		to: "#15803d",
	},
	tf2: { from: "#f97316", glyph: SwordsIcon, monogram: "TF", to: "#991b1b" },
	valheim: {
		from: "#94a3b8",
		glyph: SailboatIcon,
		monogram: "VH",
		to: "#334155",
	},
} satisfies Record<CoreGameId, GameArt>;

/**
 * Glyphs of the passed template games. Killing Floor 2 has no publisher
 * icon larger than 32px (its Steam client icon and its site favicon), so it
 * shows this glyph instead of a logo.
 */
const PASSED_TEMPLATE_ART: Partial<Record<GameId, GameArt>> = {
	"core-keeper": {
		from: "#a3a3a3",
		glyph: PickaxeIcon,
		monogram: "CK",
		to: "#404040",
	},
	cs16: {
		from: "#a3a3a3",
		glyph: CrosshairIcon,
		monogram: "CS",
		to: "#404040",
	},
	kf2: { from: "#a3a3a3", glyph: SwordIcon, monogram: "KF", to: "#404040" },
};

/** Art of a game from a template, until it gets art of its own. */
const TEMPLATE_GAME_ART: GameArt = {
	from: "#a3a3a3",
	glyph: Gamepad2Icon,
	monogram: "GS",
	to: "#404040",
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
	"core-keeper": coreKeeperLogo,
	cs2: cs2Logo,
	cs16: cs16Logo,
	gmod: gmodLogo,
	l4d2: l4d2Logo,
	"minecraft-bedrock": minecraftBedrockLogo,
	"minecraft-java": minecraftJavaLogo,
	palworld: palworldLogo,
	"project-zomboid": projectZomboidLogo,
	rust: rustLogo,
	satisfactory: satisfactoryLogo,
	terraria: terrariaLogo,
	tf2: tf2Logo,
	valheim: valheimLogo,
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
	const Glyph = (
		GAME_ART[gameId] ??
		PASSED_TEMPLATE_ART[gameId] ??
		TEMPLATE_GAME_ART
	).glyph;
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
