import { HOSTED_GAME_LIST } from "@alchemy/shared/game-templates";

import { buildLlmsIndex } from "@/lib/llms-index";
import { docsLlms } from "@/lib/source";

export const revalidate = false;

export async function GET() {
  return new Response(
    buildLlmsIndex(
      await docsLlms.index(),
      HOSTED_GAME_LIST.map((game) => game.name),
    ),
    { headers: { "Content-Type": "text/plain; charset=utf-8" } },
  );
}
