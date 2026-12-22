import type { CoreGameId, GameId } from "@alchemy/shared/games";
import { cn } from "@alchemy/ui/lib/utils";
import {
	AnchorIcon,
	AxeIcon,
	BiohazardIcon,
	BotIcon,
	BoxIcon,
	BugIcon,
	CpuIcon,
	CrosshairIcon,
	FactoryIcon,
	Gamepad2Icon,
	type LucideIcon,
	PawPrintIcon,
	PickaxeIcon,
	PlaneIcon,
	SailboatIcon,
	ShieldHalfIcon,
	ShovelIcon,
	SkullIcon,
	SwordIcon,
	SwordsIcon,
	TreesIcon,
	WrenchIcon,
} from "lucide-react";
import Image, { type StaticImageData } from "next/image";

import sevenDaysToDieLogo from "@/assets/games/7dtd.webp";
import actionSourceLogo from "@/assets/games/action-source.webp";
import aocLogo from "@/assets/games/aoc.webp";
import arkLogo from "@/assets/games/ark.webp";
import armaReforgerLogo from "@/assets/games/arma-reforger.webp";
import avorionLogo from "@/assets/games/avorion.webp";
import barotraumaLogo from "@/assets/games/barotrauma.webp";
import bb2Logo from "@/assets/games/bb2.webp";
import blackMesaLogo from "@/assets/games/black-mesa.webp";
import chivalryLogo from "@/assets/games/chivalry.webp";
import coreKeeperLogo from "@/assets/games/core-keeper.webp";
import cs2Logo from "@/assets/games/cs2.webp";
import cs2dLogo from "@/assets/games/cs2d.webp";
import cs16Logo from "@/assets/games/cs16.webp";
import cssLogo from "@/assets/games/css.webp";
import dayOfDragonsLogo from "@/assets/games/day-of-dragons.webp";
import ddnetLogo from "@/assets/games/ddnet.webp";
import dmcLogo from "@/assets/games/dmc.webp";
import dodLogo from "@/assets/games/dod.webp";
import dodsLogo from "@/assets/games/dods.webp";
import doiLogo from "@/assets/games/doi.webp";
import factorioLogo from "@/assets/games/factorio.webp";
import fofLogo from "@/assets/games/fof.webp";
import freecivLogo from "@/assets/games/freeciv.webp";
import gmodLogo from "@/assets/games/gmod.webp";
import harshDoorstopLogo from "@/assets/games/harsh-doorstop.webp";
import hl2dmLogo from "@/assets/games/hl2dm.webp";
import hldmLogo from "@/assets/games/hldm.webp";
import hldmsLogo from "@/assets/games/hldms.webp";
import insurgencyLogo from "@/assets/games/insurgency.webp";
import iosoccerLogo from "@/assets/games/iosoccer.webp";
import jabroniBrawlLogo from "@/assets/games/jabroni-brawl.webp";
import l4dLogo from "@/assets/games/l4d.webp";
import l4d2Logo from "@/assets/games/l4d2.webp";
import luantiLogo from "@/assets/games/luanti.webp";
import mcvLogo from "@/assets/games/mcv.webp";
import mindustryLogo from "@/assets/games/mindustry.webp";
import minecraftBedrockLogo from "@/assets/games/minecraft-bedrock.webp";
import minecraftJavaLogo from "@/assets/games/minecraft-java.webp";
import mtaLogo from "@/assets/games/mta.webp";
import necesseLogo from "@/assets/games/necesse.webp";
import ns2Logo from "@/assets/games/ns2.webp";
import nwnLogo from "@/assets/games/nwn.webp";
import openArenaLogo from "@/assets/games/openarena.webp";
import openttdLogo from "@/assets/games/openttd.webp";
import opforLogo from "@/assets/games/opfor.webp";
import palworldLogo from "@/assets/games/palworld.webp";
import pf2Logo from "@/assets/games/pf2.webp";
import projectCarsLogo from "@/assets/games/project-cars.webp";
import projectZomboidLogo from "@/assets/games/project-zomboid.webp";
import quakeLiveLogo from "@/assets/games/quake-live.webp";
import redEclipseLogo from "@/assets/games/red-eclipse.webp";
import ricochetLogo from "@/assets/games/ricochet.webp";
import risingWorldLogo from "@/assets/games/rising-world.webp";
import rustLogo from "@/assets/games/rust.webp";
import satisfactoryLogo from "@/assets/games/satisfactory.webp";
import skyrimTogetherLogo from "@/assets/games/skyrim-together.webp";
import surviveTheNightsLogo from "@/assets/games/survive-the-nights.webp";
import svenCoopLogo from "@/assets/games/svencoop.webp";
import terrariaLogo from "@/assets/games/terraria.webp";
import tes3mpLogo from "@/assets/games/tes3mp.webp";
import tf2Logo from "@/assets/games/tf2.webp";
import tf2cLogo from "@/assets/games/tf2c.webp";
import tfcLogo from "@/assets/games/tfc.webp";
import urbanterrorLogo from "@/assets/games/urbanterror.webp";
import valheimLogo from "@/assets/games/valheim.webp";
import veinLogo from "@/assets/games/vein.webp";
import velorenLogo from "@/assets/games/veloren.webp";
import vintageStoryLogo from "@/assets/games/vintage-story.webp";
import warforkLogo from "@/assets/games/warfork.webp";
import xonoticLogo from "@/assets/games/xonotic.webp";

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
 * Glyphs of the passed template games. Killing Floor 2, Unturned,
 * Counter-Strike: Condition Zero, Dystopia and Pirates, Vikings and Knights II
 * have no publisher icon larger than 32px (their Steam client icons and site
 * favicons), and Base Defense none larger than 64px; Nuclear Option,
 * NS2: Combat and StickyBots have only 32px Steam client icons too. They show
 * these glyphs instead of a logo.
 */
const PASSED_TEMPLATE_ART: Partial<Record<GameId, GameArt>> = {
	"base-defense": {
		from: "#a3a3a3",
		glyph: ShieldHalfIcon,
		monogram: "BD",
		to: "#404040",
	},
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
	czero: {
		from: "#a3a3a3",
		glyph: CrosshairIcon,
		monogram: "CZ",
		to: "#404040",
	},
	dystopia: { from: "#a3a3a3", glyph: CpuIcon, monogram: "DY", to: "#404040" },
	kf2: { from: "#a3a3a3", glyph: SwordIcon, monogram: "KF", to: "#404040" },
	"ns2-combat": {
		from: "#a3a3a3",
		glyph: BugIcon,
		monogram: "NC",
		to: "#404040",
	},
	"nuclear-option": {
		from: "#a3a3a3",
		glyph: PlaneIcon,
		monogram: "NO",
		to: "#404040",
	},
	pvkii: {
		from: "#a3a3a3",
		glyph: AnchorIcon,
		monogram: "PK",
		to: "#404040",
	},
	stickybots: {
		from: "#a3a3a3",
		glyph: BotIcon,
		monogram: "SB",
		to: "#404040",
	},
	unturned: {
		from: "#a3a3a3",
		glyph: TreesIcon,
		monogram: "UN",
		to: "#404040",
	},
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
	"7dtd": sevenDaysToDieLogo,
	"action-source": actionSourceLogo,
	aoc: aocLogo,
	ark: arkLogo,
	"arma-reforger": armaReforgerLogo,
	avorion: avorionLogo,
	barotrauma: barotraumaLogo,
	bb2: bb2Logo,
	"black-mesa": blackMesaLogo,
	chivalry: chivalryLogo,
	"core-keeper": coreKeeperLogo,
	cs2: cs2Logo,
	cs2d: cs2dLogo,
	cs16: cs16Logo,
	css: cssLogo,
	"day-of-dragons": dayOfDragonsLogo,
	ddnet: ddnetLogo,
	dmc: dmcLogo,
	dod: dodLogo,
	dods: dodsLogo,
	doi: doiLogo,
	factorio: factorioLogo,
	fof: fofLogo,
	freeciv: freecivLogo,
	gmod: gmodLogo,
	"harsh-doorstop": harshDoorstopLogo,
	hl2dm: hl2dmLogo,
	hldm: hldmLogo,
	hldms: hldmsLogo,
	insurgency: insurgencyLogo,
	iosoccer: iosoccerLogo,
	"jabroni-brawl": jabroniBrawlLogo,
	l4d: l4dLogo,
	l4d2: l4d2Logo,
	luanti: luantiLogo,
	mcv: mcvLogo,
	mindustry: mindustryLogo,
	"minecraft-bedrock": minecraftBedrockLogo,
	"minecraft-java": minecraftJavaLogo,
	mta: mtaLogo,
	necesse: necesseLogo,
	ns2: ns2Logo,
	nwn: nwnLogo,
	openarena: openArenaLogo,
	openttd: openttdLogo,
	opfor: opforLogo,
	palworld: palworldLogo,
	pf2: pf2Logo,
	"project-cars": projectCarsLogo,
	"project-zomboid": projectZomboidLogo,
	"quake-live": quakeLiveLogo,
	"red-eclipse": redEclipseLogo,
	ricochet: ricochetLogo,
	"rising-world": risingWorldLogo,
	rust: rustLogo,
	satisfactory: satisfactoryLogo,
	"skyrim-together": skyrimTogetherLogo,
	"survive-the-nights": surviveTheNightsLogo,
	svencoop: svenCoopLogo,
	terraria: terrariaLogo,
	tes3mp: tes3mpLogo,
	tf2: tf2Logo,
	tf2c: tf2cLogo,
	tfc: tfcLogo,
	urbanterror: urbanterrorLogo,
	valheim: valheimLogo,
	vein: veinLogo,
	veloren: velorenLogo,
	"vintage-story": vintageStoryLogo,
	warfork: warforkLogo,
	xonotic: xonoticLogo,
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
