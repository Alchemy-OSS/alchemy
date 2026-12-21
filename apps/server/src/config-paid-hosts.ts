import { EU_LOCATIONS } from "@alchemy/shared/locations";

import { checkEnv as check, splitList, envText as text } from "./config-values";

/**
 * Issue #115: paid always-on servers in the EU on Hetzner Cloud CX
 * servers, created only by the deploy job a cleared payment queues. On
 * when `PAID_HETZNER_TOKEN` is set (its own project, never `HCLOUD_TOKEN`)
 * unless `PAID_HETZNER_ENABLED` is "0". Every name the API reads for it is
 * listed here; the self-hosting docs (configuration) describe them.
 */

export const PAID_HETZNER_ENV = {
	enabled: "PAID_HETZNER_ENABLED",
	image: "PAID_HETZNER_IMAGE",
	locations: "PAID_HETZNER_LOCATIONS",
	token: "PAID_HETZNER_TOKEN",
} as const;

export const DEFAULT_PAID_HETZNER_IMAGE = "ubuntu-24.04";

export interface PaidHetznerConfig {
	/** Image of every server (`ubuntu-24.04`). */
	image: string;
	/** EU locations paid servers may be placed in, in order of preference. */
	locations: readonly string[];
	/** Project token (`PAID_HETZNER_TOKEN`). */
	token: string;
}

/** A Hetzner image name (`ubuntu-24.04`). */
const IMAGE = /^[a-z0-9][a-z0-9._-]{0,62}$/;

/** Null (off) without `PAID_HETZNER_TOKEN`, or with `PAID_HETZNER_ENABLED=0`. */
export function parsePaidHetznerConfig(
	env: Record<string, unknown>
): PaidHetznerConfig | null {
	const enabled = text(env[PAID_HETZNER_ENV.enabled]);
	check(
		enabled === null || enabled === "0" || enabled === "1",
		PAID_HETZNER_ENV.enabled,
		'must be "1" (on) or "0" (off)'
	);
	const token = text(env[PAID_HETZNER_ENV.token]);
	if (enabled === "0" || !token) {
		return null;
	}
	const listed = splitList(text(env[PAID_HETZNER_ENV.locations])).map(
		(location) => location.toLowerCase()
	);
	const locations = listed.length > 0 ? [...new Set(listed)] : EU_LOCATIONS;
	check(
		locations.every((location) =>
			(EU_LOCATIONS as readonly string[]).includes(location)
		),
		PAID_HETZNER_ENV.locations,
		`must be EU Hetzner locations among ${EU_LOCATIONS.join(", ")}`
	);
	const image = text(env[PAID_HETZNER_ENV.image]) ?? DEFAULT_PAID_HETZNER_IMAGE;
	check(
		IMAGE.test(image),
		PAID_HETZNER_ENV.image,
		'must be a Hetzner image name such as "ubuntu-24.04"'
	);
	return { image, locations: [...locations], token };
}
