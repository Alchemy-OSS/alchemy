import type { GameId } from "@alchemy/shared/games";
import Image, { type StaticImageData } from "next/image";

import cs2Logo from "@/assets/games/cs2.png";
import minecraftBedrockLogo from "@/assets/games/minecraft-bedrock.png";
import minecraftJavaLogo from "@/assets/games/minecraft-java.png";
import tf2Logo from "@/assets/games/tf2.png";
import { cn } from "@/lib/cn";

/**
 * The publisher's icon of each game, the same files as the main site
 * (`apps/web/src/assets/games`). A game without one shows a neutral dot.
 */
const GAME_LOGOS: Partial<Record<GameId, StaticImageData>> = {
  cs2: cs2Logo,
  "minecraft-bedrock": minecraftBedrockLogo,
  "minecraft-java": minecraftJavaLogo,
  tf2: tf2Logo,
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
