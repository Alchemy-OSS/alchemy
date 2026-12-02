import { type OvhEndpoint, OvhEndpointSchema } from "@alchemy/shared/ovh";

/**
 * v8: the OVHcloud Public Cloud settings. OVH is off unless every one is
 * set; a partial set refuses to boot (naming the missing variables, never
 * a value). The secrets are plain strings here: only the OVH API client
 * reads them, and they are never logged or returned.
 */
export const OVH_ENV = {
	applicationKey: "OVH_APPLICATION_KEY",
	applicationSecret: "OVH_APPLICATION_SECRET",
	consumerKey: "OVH_CONSUMER_KEY",
	endpoint: "OVH_ENDPOINT",
	projectId: "OVH_CLOUD_PROJECT_SERVICE",
} as const;

export interface OvhSettings {
	applicationKey: string;
	applicationSecret: string;
	consumerKey: string;
	/** Which OVH API the account lives on (`eu`, `ca` or `us`). */
	endpoint: OvhEndpoint;
	/** The Public Cloud project id (`serviceName` in the API paths). */
	projectId: string;
}

/** A project id that is safe inside a URL path. */
const PROJECT_ID = /^[A-Za-z0-9-]{1,64}$/;

/** Parse the OVH settings from the environment; null while OVH is off. */
export function parseOvhSettings(
	env: Record<string, string | undefined>
): OvhSettings | null {
	const values = Object.fromEntries(
		Object.entries(OVH_ENV).map(([field, name]) => [
			field,
			env[name]?.trim() ?? "",
		])
	) as Record<keyof typeof OVH_ENV, string>;
	const missing = Object.entries(OVH_ENV)
		.filter(([field]) => values[field as keyof typeof OVH_ENV] === "")
		.map(([, name]) => name);
	if (missing.length === Object.keys(OVH_ENV).length) {
		return null;
	}
	if (missing.length > 0) {
		throw new Error(
			`OVH is partly configured: set ${missing.join(", ")} too, or unset every OVH_ variable`
		);
	}
	const endpoint = OvhEndpointSchema.safeParse(values.endpoint.toLowerCase());
	if (!endpoint.success) {
		throw new Error(`${OVH_ENV.endpoint} must be one of eu, ca or us`);
	}
	if (!PROJECT_ID.test(values.projectId)) {
		throw new Error(
			`${OVH_ENV.projectId} must be the Public Cloud project id (letters, digits and dashes)`
		);
	}
	return {
		applicationKey: values.applicationKey,
		applicationSecret: values.applicationSecret,
		consumerKey: values.consumerKey,
		endpoint: endpoint.data,
		projectId: values.projectId,
	};
}
