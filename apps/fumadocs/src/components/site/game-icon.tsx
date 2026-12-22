import type { GameId } from "@alchemy/shared/games";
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
import { cn } from "@/lib/cn";

/**
 * The publisher's icon of each game, the same files as the main site
 * (`apps/web/src/assets/games`). A game without one shows a neutral dot.
 */
const GAME_LOGOS: Partial<Record<GameId, StaticImageData>> = {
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

/** Decorative: always render the game's name next to it. */
export function GameIcon({
  gameId,
  className,
}: {
  gameId: GameId;
  className?: string;
}) {
  const logo = GAME_LOGOS[gameId];
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-[22%]",
        className,
      )}
    >
      {logo ? (
        <Image
          alt=""
          className="size-full object-cover"
          draggable={false}
          sizes="64px"
          src={logo}
          unoptimized
        />
      ) : (
        <span className="size-1.5 rounded-full bg-muted-foreground" />
      )}
    </span>
  );
}
