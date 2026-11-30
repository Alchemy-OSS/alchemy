/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import {
  docsAbsoluteUrl,
  LOCAL_DOCS_URL,
  resolveDocsIndexable,
  resolveDocsUrl,
} from "./docs-site";

const URL_ONLY = { NEXT_PUBLIC_DOCS_URL: "https://docs.example.com" };

describe("resolveDocsIndexable", () => {
  test("is off when nothing is set", () => {
    expect(resolveDocsIndexable({})).toBe(false);
    expect(resolveDocsIndexable({ NODE_ENV: "production" })).toBe(false);
  });

  test("is off with a URL but no switch, like the preview", () => {
    expect(resolveDocsIndexable({ ...URL_ONLY, NODE_ENV: "production" })).toBe(
      false,
    );
  });

  test("is on with a URL and the switch set to 1 or true", () => {
    for (const value of ["1", "true", "TRUE", " true "]) {
      expect(
        resolveDocsIndexable({ ...URL_ONLY, NEXT_PUBLIC_DOCS_INDEXING: value }),
      ).toBe(true);
    }
  });

  test("is off with the switch but no URL", () => {
    expect(
      resolveDocsIndexable({
        NEXT_PUBLIC_DOCS_INDEXING: "1",
        NODE_ENV: "production",
      }),
    ).toBe(false);
    expect(
      resolveDocsIndexable({
        NEXT_PUBLIC_DOCS_INDEXING: "1",
        NEXT_PUBLIC_DOCS_URL: "   ",
      }),
    ).toBe(false);
  });

  test("ignores other switch values", () => {
    for (const value of ["0", "false", "yes", "on", ""]) {
      expect(
        resolveDocsIndexable({ ...URL_ONLY, NEXT_PUBLIC_DOCS_INDEXING: value }),
      ).toBe(false);
    }
  });

  test("never indexes a local or malformed URL", () => {
    for (const url of [
      "http://localhost:4000",
      "http://127.0.0.1:4000",
      "not a url",
      "ftp://docs.example.com",
    ]) {
      expect(
        resolveDocsIndexable({
          NEXT_PUBLIC_DOCS_INDEXING: "1",
          NEXT_PUBLIC_DOCS_URL: url,
        }),
      ).toBe(false);
    }
  });
});

describe("resolveDocsUrl", () => {
  test("trims spaces and trailing slashes", () => {
    expect(
      resolveDocsUrl({ NEXT_PUBLIC_DOCS_URL: " https://docs.example.com// " }),
    ).toBe("https://docs.example.com");
  });

  test("falls back to the local docs only outside production", () => {
    expect(resolveDocsUrl({ NODE_ENV: "development" })).toBe(LOCAL_DOCS_URL);
    expect(resolveDocsUrl({ NODE_ENV: "production" })).toBeNull();
    expect(
      resolveDocsUrl({ NEXT_PUBLIC_DOCS_URL: "nope", NODE_ENV: "production" }),
    ).toBeNull();
  });
});

describe("docsAbsoluteUrl", () => {
  test("joins a path to the base with one slash", () => {
    expect(docsAbsoluteUrl("/docs/cs2", "https://d.example")).toBe(
      "https://d.example/docs/cs2",
    );
    expect(docsAbsoluteUrl("docs", "https://d.example")).toBe(
      "https://d.example/docs",
    );
  });

  test("is null without a base", () => {
    expect(docsAbsoluteUrl("/docs", null)).toBeNull();
  });
});
