/// <reference types="bun" />
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
  createPlaygroundProxy,
  PLAYGROUND_PROXY_PATH,
} from "./playground-proxy";

interface Seen {
  body: string;
  headers: Record<string, string>;
  method: string;
  path: string;
}

let seen: Seen | null = null;
let api: ReturnType<typeof Bun.serve>;

beforeAll(() => {
  api = Bun.serve({
    fetch: async (request) => {
      const url = new URL(request.url);
      seen = {
        body: await request.text(),
        headers: Object.fromEntries(request.headers),
        method: request.method,
        path: `${url.pathname}${url.search}`,
      };
      return Response.json(
        { ok: true },
        { headers: { "set-cookie": "api=1" }, status: 201 },
      );
    },
    port: 0,
  });
});

afterAll(() => api.stop(true));

function through(target: string, init?: RequestInit, extra = "") {
  const query = `url=${encodeURIComponent(target)}${extra}`;
  const proxy = createPlaygroundProxy(`http://localhost:${api.port}`);
  return proxy(
    new Request(`https://docs.test${PLAYGROUND_PROXY_PATH}?${query}`, init),
  );
}

describe("playground proxy", () => {
  test("passes the call and the API key on, and the answer back", async () => {
    const response = await through(
      `http://localhost:${api.port}/api/servers?limit=2`,
      {
        body: '{"name":"smp"}',
        headers: {
          authorization: "Bearer agc_test",
          "content-type": "application/json",
        },
        method: "POST",
      },
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ ok: true });
    expect(seen?.method).toBe("POST");
    expect(seen?.path).toBe("/api/servers?limit=2");
    expect(seen?.body).toBe('{"name":"smp"}');
    expect(seen?.headers.authorization).toBe("Bearer agc_test");
  });

  test("keeps cookies and visitor headers out, both ways", async () => {
    const response = await through(
      `http://localhost:${api.port}/api/servers`,
      {
        headers: {
          cookie: "other-site=1",
          host: "docs.test",
          "x-forwarded-for": "192.0.2.1",
        },
      },
      "&cookie=session%3D1",
    );
    expect(seen?.headers.cookie).toBeUndefined();
    expect(seen?.headers["x-forwarded-for"]).toBeUndefined();
    expect(seen?.headers.host).toBe(`localhost:${api.port}`);
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  test("refuses every other address", async () => {
    seen = null;
    const response = await through("https://example.com/api/servers");
    expect(response.status).toBe(400);
    expect(seen).toBeNull();
  });
});
