import {
	type CapacityResource,
	CapacityResourceSchema,
	HETZNER_LIMIT_ENV,
} from "@alchemy/shared/availability";

/** `HETZNER_LIMIT_*` as numbers (unset / invalid = unknown). */
export function parseHetznerLimits(
	env: Record<string, unknown>
): Partial<Record<CapacityResource, number>> {
	const limits: Partial<Record<CapacityResource, number>> = {};
	for (const resource of CapacityResourceSchema.options) {
		const raw = env[HETZNER_LIMIT_ENV[resource]];
		const value = typeof raw === "number" ? raw : Number(raw);
		if (
			raw !== undefined &&
			raw !== "" &&
			Number.isInteger(value) &&
			value > 0
		) {
			limits[resource] = value;
		}
	}
	return limits;
}
