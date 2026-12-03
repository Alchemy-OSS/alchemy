import { OPENAPI_DOCUMENT_ID, openapi } from "./openapi";
import type { DocsPage } from "./source";

/** One `{ path, method }` pair a generated `<OpenAPIPage>` renders. */
export interface EndpointOperation {
  method: string;
  path: string;
}

const OPERATIONS_PROP = /operations=\{(\[[^\n]*?\])\}/;

/** The operations a generated endpoint page renders, read from its raw MDX. */
export function parseEndpointOperations(raw: string): EndpointOperation[] {
  const match = OPERATIONS_PROP.exec(raw);
  if (!match?.[1]) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(match[1]);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.flatMap((item: unknown) => {
      if (
        item &&
        typeof item === "object" &&
        "path" in item &&
        "method" in item &&
        typeof item.path === "string" &&
        typeof item.method === "string"
      ) {
        return [{ method: item.method, path: item.path }];
      }
      return [];
    });
  } catch {
    return [];
  }
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** "None (public)", or the security schemes that may call the route. */
function authLine(security: unknown): string {
  if (!Array.isArray(security) || security.length === 0) {
    return "None (public)";
  }
  const schemes = security.flatMap((entry) =>
    isRecord(entry) ? Object.keys(entry) : [],
  );
  const names = schemes.map((scheme) =>
    scheme === "apiKey"
      ? "API key (Bearer)"
      : scheme === "session"
        ? "session cookie"
        : scheme,
  );
  return names.length > 0 ? names.join(" or ") : "None (public)";
}

/**
 * The Markdown of one operation from the OpenAPI document: method, path,
 * summary, access, auth and parameters. Schemas stay on the reference page,
 * which the result links to.
 */
export function renderOperationMarkdown(
  document: unknown,
  { method, path }: EndpointOperation,
  referenceUrl: string | undefined,
): string {
  const paths = isRecord(document) ? document.paths : undefined;
  const item = isRecord(paths) ? paths[path] : undefined;
  const operation = isRecord(item) ? item[method.toLowerCase()] : undefined;
  const lines = [`\`${method.toUpperCase()} ${path}\``];
  if (!isRecord(operation)) {
    return lines.join("\n");
  }
  if (typeof operation.summary === "string") {
    lines.push("", operation.summary);
  }
  if (typeof operation.description === "string") {
    lines.push("", operation.description);
  }
  lines.push("", `- Auth: ${authLine(operation.security)}`);
  if (typeof operation["x-alchemy-since"] === "string") {
    lines.push(`- Since: ${operation["x-alchemy-since"]}`);
  }
  if (typeof operation.operationId === "string") {
    lines.push(`- Operation id: \`${operation.operationId}\``);
  }
  const parameters = Array.isArray(operation.parameters)
    ? operation.parameters.filter(isRecord)
    : [];
  for (const parameter of parameters) {
    if (
      typeof parameter.name === "string" &&
      typeof parameter.in === "string"
    ) {
      const required = parameter.required === true ? ", required" : "";
      lines.push(
        `- Parameter \`${parameter.name}\` (${parameter.in}${required})`,
      );
    }
  }
  if (isRecord(operation.requestBody)) {
    lines.push("- Request body: JSON");
  }
  if (referenceUrl) {
    lines.push(
      "",
      `Request and response schemas: [API reference](${referenceUrl}).`,
    );
  }
  return lines.join("\n");
}

/**
 * The Markdown copy of a generated endpoint page (`api/explorer/<tag>/...`):
 * each operation it renders, from the same document as the page. Returns
 * `null` when the page names no operation, so the caller falls back to the
 * processed Markdown.
 */
export async function endpointMarkdown(
  page: DocsPage,
  source: { getPage: (slugs: string[]) => unknown },
): Promise<string | null> {
  const operations = parseEndpointOperations(await page.data.getText("raw"));
  if (operations.length === 0) {
    return null;
  }
  // `api/explorer/<tag>/<file>` -> the tag page `api/reference/<tag>`.
  const tag = page.slugs.at(-2);
  const referenceSlugs = ["api", "reference", tag ?? ""];
  const referenceUrl =
    tag && source.getPage(referenceSlugs)
      ? `/docs/${referenceSlugs.join("/")}`
      : undefined;
  let document: unknown = null;
  try {
    document = (await openapi.getSchema(OPENAPI_DOCUMENT_ID)).bundled;
  } catch {
    document = null;
  }
  return operations
    .map((operation) =>
      renderOperationMarkdown(document, operation, referenceUrl),
    )
    .join("\n\n");
}
