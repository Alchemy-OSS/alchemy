import type { GameId } from "@alchemy/shared/games";
import Image, { type StaticImageData } from "next/image";

import sevenDaysToDieLogo from "@/assets/games/7dtd.png";
import actionSourceLogo from "@/assets/games/action-source.png";
import aocLogo from "@/assets/games/aoc.png";
import arkLogo from "@/assets/games/ark.png";
import armaReforgerLogo from "@/assets/games/arma-reforger.png";
import avorionLogo from "@/assets/games/avorion.png";
import barotraumaLogo from "@/assets/games/barotrauma.png";
import bb2Logo from "@/assets/games/bb2.png";
import blackMesaLogo from "@/assets/games/black-mesa.png";
import chivalryLogo from "@/assets/games/chivalry.png";
import coreKeeperLogo from "@/assets/games/core-keeper.png";
import cs2Logo from "@/assets/games/cs2.png";
import cs2dLogo from "@/assets/games/cs2d.png";
import cs16Logo from "@/assets/games/cs16.png";
import cssLogo from "@/assets/games/css.png";
import dayOfDragonsLogo from "@/assets/games/day-of-dragons.png";
import ddnetLogo from "@/assets/games/ddnet.png";
import dmcLogo from "@/assets/games/dmc.png";
import dodLogo from "@/assets/games/dod.png";
import dodsLogo from "@/assets/games/dods.png";
import doiLogo from "@/assets/games/doi.png";
import factorioLogo from "@/assets/games/factorio.png";
import fofLogo from "@/assets/games/fof.png";
import freecivLogo from "@/assets/games/freeciv.png";
import gmodLogo from "@/assets/games/gmod.png";
import harshDoorstopLogo from "@/assets/games/harsh-doorstop.png";
import hl2dmLogo from "@/assets/games/hl2dm.png";
import hldmLogo from "@/assets/games/hldm.png";
import hldmsLogo from "@/assets/games/hldms.png";
import insurgencyLogo from "@/assets/games/insurgency.png";
import iosoccerLogo from "@/assets/games/iosoccer.png";
import jabroniBrawlLogo from "@/assets/games/jabroni-brawl.png";
import l4dLogo from "@/assets/games/l4d.png";
import l4d2Logo from "@/assets/games/l4d2.png";
import luantiLogo from "@/assets/games/luanti.png";
import mcvLogo from "@/assets/games/mcv.png";
import mindustryLogo from "@/assets/games/mindustry.png";
import minecraftBedrockLogo from "@/assets/games/minecraft-bedrock.png";
import minecraftJavaLogo from "@/assets/games/minecraft-java.png";
import mtaLogo from "@/assets/games/mta.png";
import necesseLogo from "@/assets/games/necesse.png";
import ns2Logo from "@/assets/games/ns2.png";
import nwnLogo from "@/assets/games/nwn.png";
import openArenaLogo from "@/assets/games/openarena.png";
import openttdLogo from "@/assets/games/openttd.png";
import opforLogo from "@/assets/games/opfor.png";
import palworldLogo from "@/assets/games/palworld.png";
import pf2Logo from "@/assets/games/pf2.png";
import projectCarsLogo from "@/assets/games/project-cars.png";
import projectZomboidLogo from "@/assets/games/project-zomboid.png";
import quakeLiveLogo from "@/assets/games/quake-live.png";
import redEclipseLogo from "@/assets/games/red-eclipse.png";
import ricochetLogo from "@/assets/games/ricochet.png";
import risingWorldLogo from "@/assets/games/rising-world.png";
import rustLogo from "@/assets/games/rust.png";
import satisfactoryLogo from "@/assets/games/satisfactory.png";
import skyrimTogetherLogo from "@/assets/games/skyrim-together.png";
import surviveTheNightsLogo from "@/assets/games/survive-the-nights.png";
import svenCoopLogo from "@/assets/games/svencoop.png";
import terrariaLogo from "@/assets/games/terraria.png";
import tes3mpLogo from "@/assets/games/tes3mp.png";
import tf2Logo from "@/assets/games/tf2.png";
import tf2cLogo from "@/assets/games/tf2c.png";
import tfcLogo from "@/assets/games/tfc.png";
import urbanterrorLogo from "@/assets/games/urbanterror.png";
import valheimLogo from "@/assets/games/valheim.png";
import veinLogo from "@/assets/games/vein.png";
import velorenLogo from "@/assets/games/veloren.png";
import vintageStoryLogo from "@/assets/games/vintage-story.png";
import warforkLogo from "@/assets/games/warfork.png";
import xonoticLogo from "@/assets/games/xonotic.png";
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
