import type { LocationId } from "./plans";

/**
 * Money review #3: the location of a new Europe server when the customer
 * does not pick one (the API, the web deploy wizard, the SDK). Helsinki
 * sells the same plans at the same prices as Nuremberg and Falkenstein,
 * but Hetzner's servers there cost about 15% less, which keeps more margin
 * when a usage server reaches its monthly cap.
 */
export const DEFAULT_LOCATION = "hel1" as const satisfies LocationId;
