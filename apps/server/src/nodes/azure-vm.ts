import { type AzureConfig, azureImageFor } from "../config-azure";
import type { ArmClient, ArmRequest } from "./arm-client";
import {
	AzureGuard,
	isArmNotFound,
	isGroupNotFound,
	vmGone,
} from "./azure-guard";
import {
	type AzurePlace,
	azureNames,
	azureNodeTags,
	base64,
	COMPUTE_API_VERSION,
	DISK_API_VERSION,
	NETWORK_API_VERSION,
	type NodeBoot,
	nicBody,
	nsgBody,
	publicIpBody,
	vmBody,
} from "./azure-resources";
import { AzureRunCommand } from "./azure-run-command";
import { azureGroupPath, scopedArmClient } from "./azure-scope";
import { AzureSpotVms } from "./azure-spot";
import type { NodeSpec } from "./node-spec";
import { ProviderRefusal } from "./provider-refusal";

/**
 * The Azure resources of one node, created and removed through ARM
 * ({@link ArmClient}): a static Standard public IPv4 (unless the spec has
 * none), a NIC in the subnet of the node's region and the VM (Ubuntu, a
 * Standard SSD OS disk: 32 GiB, or `spec.diskGb`). With `AZURE_NODE_NSG=node` the node also
 * gets its own network security group (./nsg-rules.ts: closed unless the
 * config names a source, mail ports denied outbound); by default it has
 * none and the subnet's NSG, the operator's, decides what reaches it.
 * The NIC, the OS disk and the public IP are deleted with the VM
 * (`deleteOption: Delete`), so a VM removed by hand or by a cost guard
 * leaves nothing billing. Names derive from the node id, so every call is
 * idempotent and nothing but the id has to be stored. Every resource
 * carries the node's caller tags, the operator's tags
 * (`AZURE_RESOURCE_TAGS`, `AZURE_NODE_ID_TAG`) and Alchemy's own. The
 * names, tags and bodies are in ./azure-resources.ts; this file sends them.
 *
 * Every call stays inside the configured resource group
 * (./azure-scope.ts), and no VM is created or started without asking the
 * cost guard first (./azure-guard.ts): `create`, `start` and `restart` are
 * the only methods that can begin a compute charge, and each reads the
 * resource group before it writes.
 */

export type AzurePowerState =
	| "deallocated"
	| "deallocating"
	| "running"
	| "starting"
	| "stopped"
	| "stopping"
	| "unknown";

const POWER_STATES = new Set<string>([
	"deallocated",
	"deallocating",
	"running",
	"starting",
	"stopped",
	"stopping",
]);

/** The agent env a start or restart hands the VM before it runs. */
export interface NodeRestartBoot {
	userData: string;
}

/** ARM operations on the resources of nodes, in one resource group. */
export class AzureVms {
	private readonly arm: ArmClient;
	private readonly config: AzureConfig;
	private readonly guard: AzureGuard;
	private readonly groupPath: string;
	/** Scripts on a running VM (the agent update). */
	readonly commands: AzureRunCommand;
	/** Issue #99: the Spot side (Value servers). */
	readonly spot: AzureSpotVms;

	constructor(arm: ArmClient, config: AzureConfig) {
		this.groupPath = azureGroupPath(config);
		this.arm = scopedArmClient(arm, this.groupPath);
		this.config = config;
		this.guard = new AzureGuard(this.arm, this.groupPath, config);
		this.commands = new AzureRunCommand(arm, config);
		this.spot = new AzureSpotVms(arm, config);
	}

	private group(): string {
		return this.groupPath;
	}

	/**
	 * Throws a {@link ProviderRefusal} while the cost guard has the resource
	 * group stopped (or its state cannot be read). `create`, `start` and
	 * `restart` ask it themselves; this is for an early answer to a caller.
	 */
	assertGuardOpen(action: string): Promise<void> {
		return this.guard.assertOpen(action);
	}

	/** A write of a create: a resource group that is gone is a refusal, not a failure to retry. */
	private async write<T>(request: ArmRequest): Promise<T | null> {
		try {
			return await this.arm.call<T>(request);
		} catch (error) {
			if (isGroupNotFound(error)) {
				throw new ProviderRefusal(
					"resource_gone",
					`The resource group ${this.config.resourceGroup} does not exist in Azure: it was removed outside Alchemy (the cost guard does this). Nothing is created`
				);
			}
			throw error;
		}
	}

	private networkPath(type: string, name: string): string {
		return `${this.group()}/providers/Microsoft.Network/${type}/${name}`;
	}

	private vmPath(spec: Pick<NodeSpec, "id" | "kind">): string {
		return `${this.group()}/providers/Microsoft.Compute/virtualMachines/${azureNames(spec).vm}`;
	}

	/** The node's region (the config's default location when the spec names none). */
	private location(spec: NodeSpec): string {
		return spec.region ?? this.config.location;
	}

	/** Where the node's resources go and what they are tagged with. */
	private place(spec: NodeSpec): AzurePlace {
		return {
			location: this.location(spec),
			tags: azureNodeTags(this.config, spec),
		};
	}

	/** The subnet of the node's region (`AZURE_REGIONS`, else `AZURE_SUBNET_ID`). */
	private subnet(spec: NodeSpec): string {
		const subnet = this.config.regions.get(this.location(spec));
		if (!subnet) {
			throw new Error(`Region ${this.location(spec)} has no subnet configured`);
		}
		return subnet;
	}

	/**
	 * Create or update the node's own NSG (./nsg-rules.ts) and answer its
	 * id; null with `AZURE_NODE_NSG=subnet`, where the driver makes none
	 * unless the node asks for its own (`NodeSpec.ownNsg`).
	 */
	async ensureNsg(spec: NodeSpec): Promise<string | null> {
		if (!(this.config.nodeNsg === "node" || spec.ownNsg)) {
			return null;
		}
		const path = this.networkPath(
			"networkSecurityGroups",
			azureNames(spec).nsg
		);
		await this.write({
			apiVersion: NETWORK_API_VERSION,
			body: nsgBody(this.place(spec), spec),
			method: "PUT",
			path,
		});
		return path;
	}

	/**
	 * {@link ensureNsg} for a node whose VM exists. A node that asks for its
	 * own NSG may have been created without one: its NIC is then given it, so
	 * the rules hold without recreating the VM.
	 */
	async applyNsg(spec: NodeSpec): Promise<string | null> {
		const nsgId = await this.ensureNsg(spec);
		if (!(nsgId && spec.ownNsg)) {
			return nsgId;
		}
		const nic = await this.arm.call<{
			properties?: { networkSecurityGroup?: { id?: string } };
		}>({
			apiVersion: NETWORK_API_VERSION,
			method: "GET",
			path: this.networkPath("networkInterfaces", azureNames(spec).nic),
		});
		const attached = nic?.properties?.networkSecurityGroup?.id;
		if (attached?.toLowerCase() !== nsgId.toLowerCase()) {
			const ipId = spec.publicIp
				? this.networkPath("publicIPAddresses", azureNames(spec).ip)
				: null;
			await this.ensureNic(spec, nsgId, ipId);
		}
		return nsgId;
	}

	private async ensurePublicIp(spec: NodeSpec): Promise<string> {
		const path = this.networkPath("publicIPAddresses", azureNames(spec).ip);
		await this.write({
			apiVersion: NETWORK_API_VERSION,
			body: publicIpBody(this.place(spec)),
			method: "PUT",
			path,
		});
		return path;
	}

	private async ensureNic(
		spec: NodeSpec,
		nsgId: string | null,
		ipId: string | null
	): Promise<string> {
		const path = this.networkPath("networkInterfaces", azureNames(spec).nic);
		await this.write({
			apiVersion: NETWORK_API_VERSION,
			body: nicBody(this.place(spec), {
				ipId,
				nsgId,
				subnetId: this.subnet(spec),
			}),
			method: "PUT",
			path,
		});
		return path;
	}

	/** Whether the node's VM exists. */
	async exists(spec: Pick<NodeSpec, "id" | "kind">): Promise<boolean> {
		const vm = await this.arm.call({
			apiVersion: COMPUTE_API_VERSION,
			method: "GET",
			notFoundOk: true,
			path: this.vmPath(spec),
		});
		return vm !== null;
	}

	/**
	 * The cost guard, asked again once the network resources exist and right
	 * before the VM is written (they take a while to create). A refusal here
	 * removes what this create made, unless a VM of an earlier attempt is
	 * there (then nothing new was made and nothing is touched).
	 */
	private async guardVmWrite(spec: NodeSpec): Promise<void> {
		try {
			await this.guard.assertOpen("create a VM");
		} catch (error) {
			const kept = await this.exists(spec).catch(() => true);
			if (!kept) {
				await this.delete(spec).catch(() => undefined);
			}
			throw error;
		}
	}

	/**
	 * Create the network resources and the VM; resolves once it is
	 * provisioned. Refused by the cost guard before the first write
	 * ({@link AzureGuard}), so a refused create leaves nothing behind.
	 */
	async create(spec: NodeSpec, boot: NodeBoot): Promise<void> {
		await this.guard.assertOpen("create a VM");
		const nsgId = await this.ensureNsg(spec);
		const ipId = spec.publicIp ? await this.ensurePublicIp(spec) : null;
		const nicId = await this.ensureNic(spec, nsgId, ipId);
		await this.guardVmWrite(spec);
		await this.write({
			apiVersion: COMPUTE_API_VERSION,
			body: vmBody(this.place(spec), {
				boot,
				image: azureImageFor(this.config, spec.size),
				nicId,
				spec,
			}),
			method: "PUT",
			path: this.vmPath(spec),
		});
	}

	/** A call on an existing VM: a 404 means it was removed outside Alchemy. */
	private async onVm<T>(
		spec: Pick<NodeSpec, "id" | "kind">,
		request: Omit<ArmRequest, "apiVersion">
	): Promise<T | null> {
		try {
			return await this.arm.call<T>({
				apiVersion: COMPUTE_API_VERSION,
				...request,
			});
		} catch (error) {
			if (isArmNotFound(error)) {
				throw vmGone(azureNames(spec).vm);
			}
			throw error;
		}
	}

	/** Replace the agent env the VM reads at its next agent start. */
	async setUserData(
		spec: Pick<NodeSpec, "id" | "kind">,
		userData: string
	): Promise<void> {
		await this.onVm(spec, {
			body: { properties: { userData: base64(userData) } },
			method: "PATCH",
			path: this.vmPath(spec),
		});
	}

	private async action(
		spec: Pick<NodeSpec, "id" | "kind">,
		name: "deallocate" | "powerOff" | "restart" | "start"
	): Promise<void> {
		await this.onVm(spec, {
			method: "POST",
			path: `${this.vmPath(spec)}/${name}`,
		});
	}

	/**
	 * The two actions that make a VM run: the cost guard is asked first
	 * (nothing is sent on a refusal), then the VM gets its new agent env,
	 * then the guard is asked once more right before the action itself.
	 */
	private async run(
		spec: Pick<NodeSpec, "id" | "kind">,
		name: "restart" | "start",
		boot?: NodeRestartBoot
	): Promise<void> {
		const action = `${name} a VM`;
		await this.guard.assertOpen(action);
		if (boot) {
			await this.setUserData(spec, boot.userData);
			await this.guard.assertOpen(action);
		}
		await this.action(spec, name);
	}

	/** Start a stopped or deallocated VM, with `boot.userData` written first when given. */
	start(
		spec: Pick<NodeSpec, "id" | "kind">,
		boot?: NodeRestartBoot
	): Promise<void> {
		return this.run(spec, "start", boot);
	}

	/** Reboot (the agent restarts and reads the new userData). */
	restart(
		spec: Pick<NodeSpec, "id" | "kind">,
		boot?: NodeRestartBoot
	): Promise<void> {
		return this.run(spec, "restart", boot);
	}

	/** Stop the VM but keep its compute allocated (still billed). */
	stop(spec: Pick<NodeSpec, "id" | "kind">): Promise<void> {
		return this.action(spec, "powerOff");
	}

	/** Stop the VM and release its compute (not billed; disk and IP kept). */
	deallocate(spec: Pick<NodeSpec, "id" | "kind">): Promise<void> {
		return this.action(spec, "deallocate");
	}

	/** The VM's power state; null when it does not exist. */
	async powerState(
		spec: Pick<NodeSpec, "id" | "kind">
	): Promise<AzurePowerState | null> {
		const view = await this.arm.call<{ statuses?: { code?: string }[] }>({
			apiVersion: COMPUTE_API_VERSION,
			method: "GET",
			notFoundOk: true,
			path: `${this.vmPath(spec)}/instanceView`,
		});
		if (!view) {
			return null;
		}
		for (const status of view.statuses ?? []) {
			const [group, state] = (status.code ?? "").split("/");
			if (group === "PowerState" && state && POWER_STATES.has(state)) {
				return state as AzurePowerState;
			}
		}
		return "unknown";
	}

	/**
	 * Grow the OS disk to `spec.diskGb` when it is smaller (a plan's
	 * storage went up, issue #100, or extra storage was added). Azure
	 * resizes an OS disk only while its VM is deallocated, so call this
	 * only for a deallocated VM. Never shrinks and never recreates (a PATCH
	 * of the existing managed disk keeps its data): a disk
	 * that is as big or bigger, or a spec without a size, is left alone.
	 * The VM's next boot grows the partition and file system (cloud-init
	 * growpart and resizefs). Returns the size it grew from; null when
	 * nothing changed.
	 */
	async growOsDisk(
		spec: Pick<NodeSpec, "diskGb" | "id" | "kind">
	): Promise<number | null> {
		const size = await this.osDiskBelowSpec(spec);
		if (size === null || !spec.diskGb) {
			return null;
		}
		await this.arm.call({
			apiVersion: DISK_API_VERSION,
			body: { properties: { diskSizeGB: spec.diskGb } },
			method: "PATCH",
			path: this.osDiskPath(spec),
		});
		return size;
	}

	/**
	 * The OS disk's size, GiB, when it is smaller than `spec.diskGb`; null
	 * when it is as big or bigger, missing, or the spec names no size.
	 * Read only (one GET), so a caller can decide to deallocate first.
	 */
	async osDiskBelowSpec(
		spec: Pick<NodeSpec, "diskGb" | "id" | "kind">
	): Promise<number | null> {
		const want = spec.diskGb;
		if (!want) {
			return null;
		}
		const disk = await this.arm.call<{
			properties?: { diskSizeGB?: number };
		}>({
			apiVersion: DISK_API_VERSION,
			method: "GET",
			notFoundOk: true,
			path: this.osDiskPath(spec),
		});
		const size = disk?.properties?.diskSizeGB;
		return typeof size === "number" && size < want ? size : null;
	}

	private osDiskPath(spec: Pick<NodeSpec, "id" | "kind">): string {
		return `${this.group()}/providers/Microsoft.Compute/disks/${azureNames(spec).osDisk}`;
	}

	/** The node's public IPv4; null while unassigned or when it does not exist. */
	async publicIpv4(
		spec: Pick<NodeSpec, "id" | "kind">
	): Promise<string | null> {
		const ip = await this.arm.call<{ properties?: { ipAddress?: string } }>({
			apiVersion: NETWORK_API_VERSION,
			method: "GET",
			notFoundOk: true,
			path: this.networkPath("publicIPAddresses", azureNames(spec).ip),
		});
		return ip?.properties?.ipAddress ?? null;
	}

	/**
	 * Delete everything of the node: the VM (its NIC, OS disk and public IP
	 * go with it), then whatever is left (a NIC, disk or address of a
	 * half-created node) and the node's own NSG, also when the config makes
	 * none now (a node created under `AZURE_NODE_NSG=node` has one). Each
	 * step tolerates what is already gone, a missing resource group too.
	 * Never asks the cost guard: a delete only reduces cost.
	 */
	async delete(spec: Pick<NodeSpec, "id" | "kind">): Promise<void> {
		const names = azureNames(spec);
		await this.arm.call({
			apiVersion: COMPUTE_API_VERSION,
			method: "DELETE",
			notFoundOk: true,
			path: this.vmPath(spec),
		});
		const rest: [string, string][] = [
			[NETWORK_API_VERSION, this.networkPath("networkInterfaces", names.nic)],
			[
				DISK_API_VERSION,
				`${this.group()}/providers/Microsoft.Compute/disks/${names.osDisk}`,
			],
			[NETWORK_API_VERSION, this.networkPath("publicIPAddresses", names.ip)],
			[
				NETWORK_API_VERSION,
				this.networkPath("networkSecurityGroups", names.nsg),
			],
		];
		for (const [apiVersion, path] of rest) {
			await this.arm.call({
				apiVersion,
				method: "DELETE",
				notFoundOk: true,
				path,
			});
		}
	}
}
