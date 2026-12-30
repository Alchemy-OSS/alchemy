import { z } from "zod";

import {
	CapabilitySchema,
	DEFAULT_CONTAINER_CAP_ADD,
	DEFAULT_CONTAINER_PIDS_LIMIT,
} from "./games";

/**
 * Container hardening settings (v3 H2), applied by agents with feature
 * "hardened-runtime" (older agents ignore them). Defaults match the
 * catalog defaults, see `gameContainerLimits` in `@alchemy/shared/games`.
 */
export const ContainerSettingsSchema = z.object({
	/** Capabilities added back after `--cap-drop ALL`. */
	capAdd: z
		.array(CapabilitySchema)
		.max(32)
		.default(() => [...DEFAULT_CONTAINER_CAP_ADD]),
	/** `--pids-limit`. */
	pidsLimit: z
		.number()
		.int()
		.min(64)
		.max(65_536)
		.default(DEFAULT_CONTAINER_PIDS_LIMIT),
});
export type ContainerSettings = z.infer<typeof ContainerSettingsSchema>;
