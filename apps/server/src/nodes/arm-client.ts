/**
 * Azure Resource Manager client. It lives in `@alchemy/infra` so the
 * `Azure.VirtualMachine` alchemy.run resource and this API share one client.
 */
// biome-ignore lint/performance/noBarrelFile: one import path for the API's Azure modules
export {
	ARM_BASE_URL,
	type ArmClient,
	type ArmClientOptions,
	type ArmCredentials,
	ArmError,
	type ArmMethod,
	type ArmRequest,
	createArmClient,
	LOGIN_BASE_URL,
	REDACTED,
} from "@alchemy/infra/azure-arm";
