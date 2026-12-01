/**
 * "ZoneWaker" stack (go-live): the wake-on-connect waker of one network
 * zone, in the customer project. The control plane deploys it, one stage
 * per location (`waker-<location>`), the first time a server with a Static
 * IP starts in a zone that has no live waker (apps/server
 * `services/zone-wakers.ts`), so every region gets wake-on-connect without
 * an operator. Built by `buildZoneWakerCommand` (./zone-waker-command.ts);
 * it declares exactly what CustomerBase declares for one waker location
 * (./customer-wakers.ts), from the same variables.
 *
 * Operators can still run more wakers per zone (shards) with
 * `PLATFORM_WAKER_LOCATIONS` on CustomerBase; the control plane only
 * deploys a zone waker while the zone has no live waker at all.
 */
import { Stack } from "alchemy";
import { providers } from "alchemy/Hetzner";
import { RandomProvider } from "alchemy/Random";
import { Effect, Layer } from "effect";

import {
	type CustomerWakerInputs,
	deployCustomerWakers,
	readCustomerWakerInputs,
} from "./customer-wakers";
import { stateLayer } from "./state";
import { ZONE_WAKER_STACK_NAME } from "./zone-waker-command";

/**
 * The inputs of one zone waker: CustomerBase's waker inputs with exactly
 * one location. Throws a readable error otherwise.
 */
export const readZoneWakerInputs = (
	env: NodeJS.ProcessEnv
): CustomerWakerInputs => {
	const inputs = readCustomerWakerInputs({
		...env,
		// The customer project is the only project this stack touches.
		PLATFORM_HCLOUD_TOKEN: undefined,
	});
	if (inputs?.inputs.nodes.length !== 1) {
		throw new Error(
			"ZoneWaker: PLATFORM_WAKER_LOCATIONS must name exactly one location"
		);
	}
	return inputs;
};

const zoneWakerProgram = Effect.gen(function* () {
	const inputs = yield* Effect.sync(() => readZoneWakerInputs(process.env));
	const wakers = yield* deployCustomerWakers(
		inputs,
		process.env.HCLOUD_TOKEN?.trim() || undefined
	);
	const [location] = inputs.inputs.nodes.map((node) => node.location);
	const waker = location ? wakers[location] : undefined;
	return {
		/** Public IPv4 of the waker VM. */
		ipv4: waker?.ipv4,
		location,
		/** Hetzner id of the waker VM (it registers itself with the control plane). */
		serverId: waker?.serverId,
	};
});

export default Stack(
	ZONE_WAKER_STACK_NAME,
	{
		// RandomProvider: the v7 L5 host key seed (`Random("HostKeySeed")`).
		providers: Layer.mergeAll(providers(), RandomProvider()),
		state: stateLayer(),
	},
	zoneWakerProgram
);
