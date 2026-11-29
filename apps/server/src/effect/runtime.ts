/**
 * The one `ManagedRuntime` of the API, built from the app layer. `index.ts`
 * creates it at boot and disposes it on shutdown; apps built without
 * `index.ts` (tests) get one on first use.
 *
 * Pattern: effect 4.0.6 `ai-docs/src/04_integration/10_managed-runtime.ts`
 * (ManagedRuntime with Hono).
 */
import { ManagedRuntime } from "effect";

import type { AppDeps } from "../types";
import { type AppServices, appLayer } from "./services";

export type AppRuntime = ManagedRuntime.ManagedRuntime<AppServices, never>;

const runtimes = new WeakMap<AppDeps, AppRuntime>();

/** Build the runtime of `deps` (replacing a previous one). */
export function createAppRuntime(deps: AppDeps): AppRuntime {
	const runtime = ManagedRuntime.make(appLayer(deps));
	runtimes.set(deps, runtime);
	return runtime;
}

/** The runtime of `deps`, built on first use. */
export function appRuntimeFor(deps: AppDeps): AppRuntime {
	return runtimes.get(deps) ?? createAppRuntime(deps);
}

/** Dispose the runtime of `deps` (no-op when none was built). */
export async function disposeAppRuntime(deps: AppDeps): Promise<void> {
	const runtime = runtimes.get(deps);
	runtimes.delete(deps);
	await runtime?.dispose();
}
