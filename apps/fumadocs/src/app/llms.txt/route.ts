import { GAME_LIST } from "@alchemy/shared/games";

import { buildLlmsIndex } from "@/lib/llms-index";
import { docsLlms } from "@/lib/source";

export const revalidate = false;

export async function GET() {
  return new Response(
    buildLlmsIndex(
      await docsLlms.index(),
      GAME_LIST.map((game) => game.name),
    ),
    { headers: { "Content-Type": "text/plain; charset=utf-8" } },
  );
}
