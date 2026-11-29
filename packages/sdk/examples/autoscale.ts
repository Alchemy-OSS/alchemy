/**
 * Resize one server to its load: up a plan when memory or player slots stay
 * above 85% for ten minutes, down a plan after a quiet hour.
 *
 * A plan change restarts the game, so by default it waits until nobody is
 * online. Run with `--dry-run` first to see what it would do.
 *
 *   ALCHEMY_API_URL=https://api.example.com ALCHEMY_API_KEY=agc_... bun examples/autoscale.ts <server-id> [--dry-run]
 *
 * The key must be an owner key with the View console and Billing permissions.
 */
import { Alchemy, Autoscaler } from "../src/index";

const [serverId, flag] = process.argv.slice(2);
if (!serverId) {
	throw new Error("Usage: autoscale.ts <server-id> [--dry-run]");
}

const client = new Alchemy();
const scaler = new Autoscaler(
	client,
	serverId,
	{ plans: ["spark", "ember", "blaze"] },
	{
		dryRun: flag === "--dry-run",
		onDecision: (decision, server) => {
			const target = "target" in decision ? ` -> ${decision.target}` : "";
			console.log(
				`${new Date().toISOString()} ${server.name} on ${server.planId}: ${decision.action}${target} (${decision.reason})`
			);
		},
		onError: (error) => console.error("autoscale:", error),
	}
);

const stop = new AbortController();
process.once("SIGINT", () => stop.abort());
await scaler.run(stop.signal);
