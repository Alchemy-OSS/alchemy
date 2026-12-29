import { gateOpen } from "@alchemy/shared/release";
import { Hono } from "hono";

import type { AppDeps } from "../types";
import { createAgentBundleRoutes } from "./agent-bundle";
import { createFastDlFileRoutes } from "./fastdl-files";

/** Downloads without a sign-in: the agent bundle and, once released, FastDL. */
export function createPublicDownloadRoutes(deps: AppDeps) {
	const app = new Hono();
	app.route("/", createAgentBundleRoutes(deps));
	if (gateOpen("fastdl", deps.released)) {
		app.route("/", createFastDlFileRoutes(deps));
	}
	return app;
}
