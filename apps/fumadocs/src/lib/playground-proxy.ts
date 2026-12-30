import { createOpenAPI } from "fumadocs-openapi/server";

/**
 * "Try in Playground" on the API pages. The API answers browsers of its own
 * app only (CORS), so the docs server passes the request on: the browser
 * talks to the docs, and the docs talk to the API.
 */
export const PLAYGROUND_PROXY_PATH = "/api/proxy";

/**
 * Headers that belong to the visit of the docs, not to the API call. Cookies
 * may come from other sites on the same domain. The `session` option of the
 * playground sends its cookie in the address, where it could end up in a
 * log, so it is dropped too: requests are signed in with an API key.
 */
const DROPPED_HEADERS = [
  "connection",
  "cookie",
  "expect",
  "forwarded",
  "host",
  "keep-alive",
  "referer",
  "transfer-encoding",
  "true-client-ip",
  "upgrade",
  "x-real-ip",
];
const DROPPED_PREFIXES = ["cf-", "sec-", "x-forwarded-"];

function withoutVisitHeaders(request: Request): Request {
  for (const name of [...request.headers.keys()]) {
    if (
      DROPPED_HEADERS.includes(name) ||
      DROPPED_PREFIXES.some((prefix) => name.startsWith(prefix))
    ) {
      request.headers.delete(name);
    }
  }
  return request;
}

/** Passes playground requests on to the API at `apiUrl` and nowhere else. */
export function createPlaygroundProxy(
  apiUrl: string,
): (request: Request) => Promise<Response> {
  const proxy = createOpenAPI().createProxy({
    allowedOrigins: [new URL(apiUrl).origin],
    overrides: { request: withoutVisitHeaders },
  });
  return async (request) => {
    const response = await proxy.handle(request);
    // A cookie of the API must not be set for the docs.
    response.headers.delete("set-cookie");
    return response;
  };
}
