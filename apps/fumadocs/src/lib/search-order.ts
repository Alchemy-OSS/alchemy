/** One row of the search endpoint's answer (fumadocs `SortedResult`). */
export interface SearchRow {
  type: "heading" | "page" | "text";
  url: string;
}

const API_PREFIX = "/docs/api";

/**
 * Words that say the reader is after the HTTP API itself. Such a search
 * keeps the engine's own order; any other puts the guides first. Methods
 * count only in capitals: "delete a server" is about the panel.
 */
const API_WORDS =
  /(^|[^a-z])(api|sdk|endpoints?|curl|https?|json|websocket)([^a-z]|$)/i;
const HTTP_METHODS = /(^|[^A-Za-z])(GET|POST|PUT|PATCH|DELETE)([^A-Za-z]|$)/;

export function isApiQuery(query: string): boolean {
  return (
    query.includes("/") || API_WORDS.test(query) || HTTP_METHODS.test(query)
  );
}

function isApiPage(url: string): boolean {
  return url === API_PREFIX || url.startsWith(`${API_PREFIX}/`);
}

/**
 * The API reference repeats every topic (backups, files, players...) as
 * endpoint tables, so a plain search like "backups" used to list three API
 * pages before the guide most readers want. This moves each API page, with
 * its headings and lines, after the guides, keeping the order within both.
 * Searches that name the API keep the engine's order.
 */
export function guidesFirst<T extends SearchRow>(
  rows: readonly T[],
  query: string,
): T[] {
  if (isApiQuery(query)) {
    return [...rows];
  }
  const guides: T[] = [];
  const api: T[] = [];
  let target = guides;
  for (const row of rows) {
    if (row.type === "page") {
      target = isApiPage(row.url) ? api : guides;
    }
    target.push(row);
  }
  return [...guides, ...api];
}
