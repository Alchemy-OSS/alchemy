import { DEFAULT_LOCATION } from "@alchemy/shared/default-location";
import { LOCATIONS, type LocationId } from "@alchemy/shared/locations";

/** Where the specs create servers: the location a new server gets by default. */
export const OPEN_LOCATION: LocationId = DEFAULT_LOCATION;

/** {@link OPEN_LOCATION} as the region step names it. */
export const OPEN_LOCATION_CITY = LOCATIONS[OPEN_LOCATION].city;
