import { API_ROUTES } from "./openapi";
import type { ApiRoute } from "./openapi-route";
import { releasedRoutes } from "./release";

/**
 * The routes customers may see: `API_ROUTES` (`./openapi`) without those
 * of unreleased features (`./release`). The OpenAPI document, the docs
 * reference, the SDK and the MCP tools are built from this list; the
 * API's own registry keeps every route, and the API mounts a gated route
 * group only once its feature is released.
 */
export const PUBLISHED_API_ROUTES: readonly ApiRoute[] =
	releasedRoutes(API_ROUTES);
