import { Unowned } from "alchemy/AdoptPolicy";
import { deepEqual, isResolved } from "alchemy/Diff";
import {
	collection,
	ProviderCollection,
	effect as providerEffect,
} from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import { Stack } from "alchemy/Stack";
import { Stage } from "alchemy/Stage";
import { createInternalTags, hasTags, stripInternalTags } from "alchemy/Tags";
import { Context, Data, Effect, Layer } from "effect";

import {
	type ArmClient,
	ArmError,
	type ArmRequest,
	createArmClient,
} from "./azure-arm";
import {
	azureVmPaths,
	AZURE_COMPUTE_API_VERSION as COMPUTE,
	AZURE_DISK_API_VERSION as DISK,
	AZURE_NETWORK_API_VERSION as NETWORK,
	nicBody,
	nsgBody,
	publicIpBody,
	REPLACE_PROPS,
	UPDATE_PROPS,
	type VirtualMachineAttributes,
	type VirtualMachineProps,
	vmBody,
	vmPatchBody,
} from "./azure-vm-bodies";

/**
 * `Azure.VirtualMachine`: an alchemy.run resource for one Linux VM on Azure
 * Resource Manager (plain REST, no SDK), with its own network security
 * group, NIC and optional static public IPv4. Create, update in place
 * (size, userData, inbound rules, tags), replace (anything the VM is built
 * from) and delete with all four resources gone, like the Hetzner resources
 * of alchemy itself. First-boot cloud-init comes from the caller (Alchemy's
 * nodes use `azureNodeCustomData` of ./azure-node-boot.ts).
 *
 * @example
 * ```ts
 * const vm = yield* VirtualMachine("game-1", {
 *   name: "alch-gs-1-vm", resourceGroup: "alchemy-admin-sea", location: "eastasia",
 *   size: "Standard_B2als_v2", subnetId, sshPublicKey,
 *   customData: azureNodeCustomData({ agentBundleSha256, agentBundleUrl }),
 *   inboundRules: [{ protocol: "Tcp", ports: "25565" }],
 * });
 * ```
 */

/** The ARM client and subscription every Azure resource here works in. */
export class AzureArm extends Context.Service<
	AzureArm,
	{ client: ArmClient; subscriptionId: string }
>()("AlchemyAzure.Arm") {}

export class Providers extends ProviderCollection<Providers>()(
	"AlchemyAzure"
) {}

export type VirtualMachine = Resource<
	"Azure.VirtualMachine",
	VirtualMachineProps,
	VirtualMachineAttributes,
	never,
	Providers
>;
export const VirtualMachine = Resource<VirtualMachine>("Azure.VirtualMachine");

/** An ARM call that failed (`code`: Azure's, e.g. `SkuNotAvailable`). */
export class AzureArmFailure extends Data.TaggedError("Azure.ArmFailure")<{
	code: string;
	message: string;
	status: number;
}> {}

export class AzureVmNotResolved extends Data.TaggedError(
	"Azure.VmNotResolved"
)<{ name: string }> {}

interface ArmVm {
	id: string;
	location: string;
	name: string;
	properties?: {
		hardwareProfile?: { vmSize?: string };
		instanceView?: { statuses?: { code?: string }[] };
		vmId?: string;
	};
	tags?: Record<string, string>;
}

interface ArmNic {
	id: string;
	properties?: {
		ipConfigurations?: {
			properties?: {
				privateIPAddress?: string;
				publicIPAddress?: { id?: string };
			};
		}[];
		networkSecurityGroup?: { id?: string };
	};
}

interface ArmIp {
	id: string;
	properties?: { ipAddress?: string };
}

const RESOURCE_GROUP = /\/resourceGroups\/([^/]+)\//i;
const resourceGroupOf = (id: string) => RESOURCE_GROUP.exec(id)?.[1] ?? "";

/** Defaults filled in, so `{}` and `{ publicIp: true }` diff as equal. */
const normalized = (props: VirtualMachineProps): VirtualMachineProps => ({
	...props,
	adminUsername: props.adminUsername ?? "azureuser",
	inboundRules: props.inboundRules ?? [],
	osDiskGb: props.osDiskGb ?? 32,
	osDiskType: props.osDiskType ?? "StandardSSD_LRS",
	publicIp: props.publicIp ?? true,
	tags: props.tags ?? {},
});

/** The ARM calls of the provider, over the `AzureArm` client. */
function armOps(client: ArmClient, subscriptionId: string) {
	const arm = <T>(request: ArmRequest) =>
		Effect.tryPromise({
			catch: (error) =>
				error instanceof ArmError
					? new AzureArmFailure({
							code: error.code,
							message: error.message,
							status: error.status,
						})
					: new AzureArmFailure({
							code: "RequestFailed",
							message: error instanceof Error ? error.message : String(error),
							status: 0,
						}),
			try: () => client.call<T>(request),
		});
	const paths = (resourceGroup: string, name: string) =>
		azureVmPaths(subscriptionId, resourceGroup, name);

	/** The VM as it is now, with its NIC and IP; undefined when it is gone. */
	const observe = Effect.fn(function* (resourceGroup: string, name: string) {
		const path = paths(resourceGroup, name);
		const vm = yield* arm<ArmVm>({
			apiVersion: COMPUTE,
			method: "GET",
			notFoundOk: true,
			path: path.vm,
			query: { $expand: "instanceView" },
		});
		if (!vm) {
			return;
		}
		const nic = yield* arm<ArmNic>({
			apiVersion: NETWORK,
			method: "GET",
			notFoundOk: true,
			path: path.nic,
		});
		const config = nic?.properties?.ipConfigurations?.[0]?.properties;
		const ipId = config?.publicIPAddress?.id ?? null;
		const ip = ipId
			? yield* arm<ArmIp>({
					apiVersion: NETWORK,
					method: "GET",
					notFoundOk: true,
					path: ipId,
				})
			: null;
		const power = vm.properties?.instanceView?.statuses
			?.map((status) => status.code ?? "")
			.find((code) => code.startsWith("PowerState/"));
		const attrs: VirtualMachineAttributes = {
			id: vm.id,
			location: vm.location,
			name: vm.name,
			nicId: nic?.id ?? path.nic,
			nsgId: nic?.properties?.networkSecurityGroup?.id ?? path.nsg,
			powerState: power ? power.slice("PowerState/".length) : null,
			privateIpv4: config?.privateIPAddress ?? null,
			publicIpId: ipId,
			publicIpv4: ip?.properties?.ipAddress ?? null,
			resourceGroup,
			size: vm.properties?.hardwareProfile?.vmSize ?? "",
			tags: stripInternalTags(vm.tags),
			vmId: vm.properties?.vmId ?? "",
		};
		return { attrs, tags: vm.tags ?? {} };
	});

	return { arm, observe, paths };
}

/** The provider's operations; needs `AzureArm` (and the stack's `Stack`/`Stage`). */
export const virtualMachineService = Effect.gen(function* () {
	const { client, subscriptionId } = yield* AzureArm;
	const { arm, observe, paths } = armOps(client, subscriptionId);

	return {
		delete: Effect.fn(function* ({
			output,
		}: {
			output: VirtualMachineAttributes;
		}) {
			const path = paths(output.resourceGroup, output.name);
			// The VM first (it holds the NIC), then whatever outlived it; gone is fine.
			const steps: [string, string][] = [
				[path.vm, COMPUTE],
				[path.nic, NETWORK],
				[path.ip, NETWORK],
				[path.nsg, NETWORK],
				[path.disk, DISK],
			];
			for (const [target, apiVersion] of steps) {
				yield* arm({
					apiVersion,
					method: "DELETE",
					notFoundOk: true,
					path: target,
				});
			}
		}),

		diff: Effect.fn(function* ({
			news,
			olds,
		}: {
			news: unknown;
			olds: VirtualMachineProps | undefined;
		}) {
			if (!(olds && isResolved<VirtualMachineProps>(news as never))) {
				return;
			}
			const next = normalized(news as VirtualMachineProps);
			const prev = normalized(olds);
			const changed = (key: keyof VirtualMachineProps) =>
				!deepEqual(prev[key], next[key]);
			if (REPLACE_PROPS.some(changed)) {
				// Same name, same group: the new VM's resources need the old ones gone.
				const sameNames =
					next.name === prev.name && next.resourceGroup === prev.resourceGroup;
				return { action: "replace" as const, deleteFirst: sameNames };
			}
			if (UPDATE_PROPS.some(changed)) {
				return { action: "update" as const };
			}
			return { action: "noop" as const };
		}),

		list: Effect.fn(function* () {
			const stack = yield* Stack;
			const stage = yield* Stage;
			const found: VirtualMachineAttributes[] = [];
			let request: ArmRequest | null = {
				apiVersion: COMPUTE,
				method: "GET",
				path: `/subscriptions/${subscriptionId}/providers/Microsoft.Compute/virtualMachines`,
			};
			while (request) {
				const page: { nextLink?: string; value?: ArmVm[] } | null = yield* arm<{
					nextLink?: string;
					value?: ArmVm[];
				}>(request);
				for (const vm of page?.value ?? []) {
					const tags = vm.tags ?? {};
					if (
						tags["alchemy::stack"] === stack.name &&
						tags["alchemy::stage"] === stage
					) {
						const seen = yield* observe(resourceGroupOf(vm.id), vm.name);
						if (seen) {
							found.push(seen.attrs);
						}
					}
				}
				request = page?.nextLink ? nextPage(page.nextLink) : null;
			}
			return found;
		}),

		read: Effect.fn(function* ({
			id,
			olds,
			output,
		}: {
			id: string;
			olds: VirtualMachineProps | undefined;
			output: VirtualMachineAttributes | undefined;
		}) {
			const group = output?.resourceGroup ?? olds?.resourceGroup;
			const name = output?.name ?? olds?.name;
			if (!(group && name)) {
				return;
			}
			const found = yield* observe(group, name);
			if (!found) {
				return;
			}
			const ours = hasTags(yield* createInternalTags(id), found.tags);
			return ours ? found.attrs : Unowned(found.attrs);
		}),

		reconcile: Effect.fn(function* ({
			id,
			news,
			output,
		}: {
			id: string;
			news: VirtualMachineProps;
			output: VirtualMachineAttributes | undefined;
		}) {
			const tags = { ...(news.tags ?? {}), ...(yield* createInternalTags(id)) };
			const path = paths(news.resourceGroup, news.name);
			// NSG, IP and NIC are PUT every time: ARM answers the same resource when nothing changed.
			const nsg = yield* arm<{ id?: string }>({
				apiVersion: NETWORK,
				body: nsgBody(news, tags),
				method: "PUT",
				path: path.nsg,
			});
			let ipId: string | null = null;
			if (news.publicIp ?? true) {
				const ip = yield* arm<{ id?: string }>({
					apiVersion: NETWORK,
					body: publicIpBody(news, tags),
					method: "PUT",
					path: path.ip,
				});
				ipId = ip?.id ?? path.ip;
			}
			const nic = yield* arm<{ id?: string }>({
				apiVersion: NETWORK,
				body: nicBody(news, tags, { ip: ipId, nsg: nsg?.id ?? path.nsg }),
				method: "PUT",
				path: path.nic,
			});
			const existing = output
				? yield* arm<ArmVm>({
						apiVersion: COMPUTE,
						method: "GET",
						notFoundOk: true,
						path: path.vm,
					})
				: null;
			yield* existing
				? arm({
						apiVersion: COMPUTE,
						body: vmPatchBody(news, tags),
						method: "PATCH",
						path: path.vm,
					})
				: arm({
						apiVersion: COMPUTE,
						body: vmBody(news, tags, nic?.id ?? path.nic),
						method: "PUT",
						path: path.vm,
					});
			const found = yield* observe(news.resourceGroup, news.name);
			if (!found) {
				return yield* new AzureVmNotResolved({ name: news.name });
			}
			return found.attrs;
		}),
		stables: [
			"id",
			"vmId",
			"name",
			"resourceGroup",
			"location",
			"nsgId",
			"nicId",
			"publicIpId",
			"publicIpv4",
		] as Extract<keyof VirtualMachineAttributes, string>[],
	};
});

/** The next page of a list (`nextLink` is a full URL with its own api-version). */
function nextPage(link: string): ArmRequest {
	const url = new URL(link);
	const query = Object.fromEntries(url.searchParams);
	const { "api-version": apiVersion = COMPUTE, ...rest } = query;
	return { apiVersion, method: "GET", path: url.pathname, query: rest };
}

export const VirtualMachineProvider = () =>
	providerEffect(VirtualMachine, virtualMachineService);

/**
 * `AzureArm` from `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`
 * and `AZURE_SUBSCRIPTION_ID`. A stack without them still builds; the
 * first Azure call says what is missing.
 */
export const azureArmFromEnv = (
	env: Record<string, string | undefined> = process.env
) =>
	Layer.sync(AzureArm, () => {
		const keys = [
			"AZURE_TENANT_ID",
			"AZURE_CLIENT_ID",
			"AZURE_CLIENT_SECRET",
			"AZURE_SUBSCRIPTION_ID",
		] as const;
		const missing = keys.filter((key) => !env[key]);
		if (missing.length > 0) {
			const refuse = () =>
				Promise.reject(
					new Error(`Azure is not configured: set ${missing.join(", ")}`)
				);
			return { client: { call: refuse }, subscriptionId: "" };
		}
		return {
			client: createArmClient({
				clientId: env.AZURE_CLIENT_ID ?? "",
				clientSecret: env.AZURE_CLIENT_SECRET ?? "",
				tenantId: env.AZURE_TENANT_ID ?? "",
			}),
			subscriptionId: env.AZURE_SUBSCRIPTION_ID ?? "",
		};
	});

/** Register the Azure resources (with `AzureArm` from the env) in a stack's providers. */
export const providers = () =>
	Layer.effect(Providers, collection([VirtualMachine])).pipe(
		Layer.provide(VirtualMachineProvider()),
		Layer.provideMerge(azureArmFromEnv())
	);
