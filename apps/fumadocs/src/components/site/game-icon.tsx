import type { GameId } from "@alchemy/shared/games";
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
import { cn } from "@/lib/cn";

/**
 * The publisher's icon of each game, the same files as the main site
 * (`apps/web/src/assets/games`). A game without one shows a neutral dot.
 */
const GAME_LOGOS: Partial<Record<GameId, StaticImageData>> = {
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
