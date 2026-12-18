import { createFromSource } from "fumadocs-core/search/server";

import { guidesFirst, type SearchRow } from "@/lib/search-order";
import { source } from "@/lib/source";

const server = createFromSource(source);

/** fumadocs' search, with the guides listed before the API reference. */
export async function GET(request: Request): Promise<Response> {
  const response = await server.GET(request);
  if (!response.ok) {
    return response;
  }
  const query = new URL(request.url).searchParams.get("query") ?? "";
  const rows = (await response.json()) as SearchRow[];
  return Response.json(guidesFirst(rows, query));
}
