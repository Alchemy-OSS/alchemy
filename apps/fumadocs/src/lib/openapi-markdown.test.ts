/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { tagFileName } from "../../scripts/generate-openapi";
import { referenceTags } from "./openapi";
import {
  parseEndpointOperations,
  renderOperationMarkdown,
} from "./openapi-markdown";

describe("API reference", () => {
  test("one page per tag, named after the tag in kebab case", () => {
    expect(tagFileName("Catalog")).toBe("catalog");
    expect(tagFileName("Cross promo")).toBe("cross-promo");
  });

  test("every tag gets a description for its page, in registry order", () => {
    const tags = referenceTags([
      { tag: "Catalog" },
      { tag: "Health" },
      { tag: "Catalog" },
    ]);
    expect(tags.map((tag) => tag.name)).toEqual(["Catalog", "Health"]);
    expect(tags[0]?.description).toStartWith("All 2 Catalog routes");
    expect(tags[1]?.description).toStartWith("The Health route");
  });

  test("reads the operations of a generated page", () => {
    const raw = `<OpenAPIPage document="alchemy" webhooks={[]} operations={[{"path":"/api/catalog","method":"get"}]} showTitle />`;
    expect(parseEndpointOperations(raw)).toEqual([
      { method: "get", path: "/api/catalog" },
    ]);
    expect(parseEndpointOperations("# No operations")).toEqual([]);
  });

  test("renders an operation as Markdown with its schemas", () => {
    const document = {
      paths: {
        "/api/servers/{id}/power": {
          post: {
            description: "Requires permission: power. Added in API v1.",
            operationId: "postApiServersIdPower",
            parameters: [
              {
                in: "path",
                name: "id",
                required: true,
                schema: { type: "string" },
              },
            ],
            requestBody: {
              content: {
                "application/json": {
                  schema: { properties: { action: { type: "string" } } },
                },
              },
            },
            responses: {
              "200": {
                content: {
                  "application/json": {
                    schema: { properties: { ok: { const: true } } },
                  },
                },
                description: "OK",
              },
              default: { description: "Error" },
            },
            security: [{ session: [] }, { apiKey: [] }],
            summary: "Power action",
          },
        },
      },
    };
    const markdown = renderOperationMarkdown(document, {
      method: "post",
      path: "/api/servers/{id}/power",
    });
    expect(markdown).toContain("## `POST /api/servers/{id}/power`");
    expect(markdown).toContain("Requires permission: power. Added in API v1.");
    expect(markdown).toContain("- Auth: session cookie or API key (Bearer)");
    expect(markdown).toContain("- Parameter `id` (string, path, required)");
    expect(markdown).toContain("**Request body (application/json)**");
    expect(markdown).toContain('"action"');
    expect(markdown).toContain("**Response 200 (application/json)**");
    expect(markdown).not.toContain("Response default");
  });

  test("a route without a JSON answer says what it answers", () => {
    const document = {
      paths: {
        "/health/live": {
          get: {
            responses: { "302": { description: "Redirect" } },
            security: [],
            summary: "Liveness",
          },
        },
      },
    };
    const markdown = renderOperationMarkdown(document, {
      method: "get",
      path: "/health/live",
    });
    expect(markdown).toContain("- Auth: None (public)");
    expect(markdown).toContain("**Response 302**: Redirect");
  });
});
