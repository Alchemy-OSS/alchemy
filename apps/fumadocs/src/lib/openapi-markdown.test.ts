/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { endpointFileName } from "../../scripts/generate-openapi";
import {
  parseEndpointOperations,
  renderOperationMarkdown,
} from "./openapi-markdown";
import { isUnindexedDocsPage } from "./seo";

describe("endpoint explorer", () => {
  test("file names are the method and the route in kebab case", () => {
    expect(endpointFileName("GET", "/api/servers/{id}/domains")).toBe(
      "get-servers-id-domains",
    );
    expect(endpointFileName("delete", "/api/account/api-keys/{keyId}")).toBe(
      "delete-account-api-keys-key-id",
    );
    expect(endpointFileName("get", "/health/live")).toBe("get-health-live");
  });

  test("reads the operations of a generated page", () => {
    const raw = `<OpenAPIPage document="alchemy" operations={[{"path":"/api/catalog","method":"get"}]} showDescription />`;
    expect(parseEndpointOperations(raw)).toEqual([
      { method: "get", path: "/api/catalog" },
    ]);
    expect(parseEndpointOperations("# No operations")).toEqual([]);
  });

  test("renders an operation as Markdown with a link to the reference", () => {
    const document = {
      paths: {
        "/api/catalog": {
          get: {
            operationId: "getApiCatalog",
            security: [],
            summary: "Games and plans",
            "x-alchemy-since": "v3",
          },
        },
      },
    };
    const markdown = renderOperationMarkdown(
      document,
      { method: "get", path: "/api/catalog" },
      "/docs/api/reference/catalog",
    );
    expect(markdown).toContain("`GET /api/catalog`");
    expect(markdown).toContain("- Auth: None (public)");
    expect(markdown).toContain("(/docs/api/reference/catalog)");
  });

  test("only the endpoint pages stay out of search", () => {
    expect(isUnindexedDocsPage(["api", "explorer", "catalog", "get"])).toBe(
      true,
    );
    expect(isUnindexedDocsPage(["api", "explorer"])).toBe(false);
    expect(isUnindexedDocsPage(["api", "reference", "catalog"])).toBe(false);
  });
});
