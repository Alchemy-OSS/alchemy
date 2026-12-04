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

/** A schema as a fenced JSON block under a bold label. */
function schemaBlock(label: string, schema: unknown): string[] {
  return [
    "",
    `**${label}**`,
    "",
    "```json",
    JSON.stringify(schema, null, 2),
    "```",
  ];
}

/** Each media type of a request body or response, with its schema. */
function contentBlocks(label: string, value: unknown): string[] {
  const content = isRecord(value) ? value.content : undefined;
  if (!isRecord(content)) {
    return [];
  }
  return Object.entries(content).flatMap(([type, media]) =>
    isRecord(media) && media.schema !== undefined
      ? schemaBlock(`${label} (${type})`, media.schema)
      : [],
  );
}

/**
 * The Markdown of one operation from the OpenAPI document: method, path,
 * summary, description (permission and version), auth, parameters, and the
 * request and response schemas in full, for the Markdown copy of the page
 * and `llms-full.txt`.
 */
export function renderOperationMarkdown(
  document: unknown,
  { method, path }: EndpointOperation,
): string {
  const paths = isRecord(document) ? document.paths : undefined;
  const item = isRecord(paths) ? paths[path] : undefined;
  const operation = isRecord(item) ? item[method.toLowerCase()] : undefined;
  const lines = [`## \`${method.toUpperCase()} ${path}\``];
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
      const type =
        isRecord(parameter.schema) && typeof parameter.schema.type === "string"
          ? `${parameter.schema.type}, `
          : "";
      lines.push(
        `- Parameter \`${parameter.name}\` (${type}${parameter.in}${required})`,
      );
    }
  }
  lines.push(...contentBlocks("Request body", operation.requestBody));
  const responses = isRecord(operation.responses) ? operation.responses : {};
  for (const [status, response] of Object.entries(responses)) {
    if (status === "default") {
      continue;
    }
    const blocks = contentBlocks(`Response ${status}`, response);
    if (blocks.length > 0) {
      lines.push(...blocks);
    } else if (isRecord(response) && typeof response.description === "string") {
      lines.push("", `**Response ${status}**: ${response.description}`);
    }
  }
  return lines.join("\n");
}

/**
 * The Markdown copy of a generated reference page (`api/reference/<tag>`):
 * each operation it renders, from the same document as the page. Returns
 * `null` when the page names no operation, so the caller falls back to the
 * processed Markdown.
 */
export async function endpointMarkdown(page: DocsPage): Promise<string | null> {
  const operations = parseEndpointOperations(await page.data.getText("raw"));
  if (operations.length === 0) {
    return null;
  }
  let document: unknown = null;
  try {
    document = (await openapi.getSchema(OPENAPI_DOCUMENT_ID)).bundled;
  } catch {
    document = null;
  }
  const intro =
    typeof page.data.description === "string" ? [page.data.description] : [];
  return [
    ...intro,
    "Errors use the shared `ApiError` body: `{ error: { code, message, details? } }`.",
    ...operations.map((operation) =>
      renderOperationMarkdown(document, operation),
    ),
  ].join("\n\n");
}
