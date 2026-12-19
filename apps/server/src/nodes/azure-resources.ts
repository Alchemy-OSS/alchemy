import type { AzureConfig, AzureImage } from "../config-azure";
import { mergeAzureTags } from "../config-azure-tags";
import { throwawaySshPublicKey } from "./azure-ssh-key";
import type { NodeSpec } from "./node-spec";
import { nsgRules } from "./nsg-rules";

/**
 * What the Azure resources of one node look like: their names, their tags
 * and the ARM body of each (public IP, NIC, network security group, VM).
 * Nothing here talks to Azure; ./azure-vm.ts sends these bodies, in order
 * and behind the cost guard.
 */

export const NETWORK_API_VERSION = "2024-05-01";
export const COMPUTE_API_VERSION = "2024-07-01";
/** Managed disks have their own API versions. */
export const DISK_API_VERSION = "2024-03-02";

/** Tag every node resource carries (Infra's budget sweep and cleanup find them by it). */
export const AZURE_MANAGED_TAG = "alchemy-managed";
/** Size of every node's OS disk in GiB (the default Ubuntu images are 30 GiB; a larger image is refused by Azure). */
export const OS_DISK_GB = 32;
const ADMIN_USER = "alchemy";

export interface AzureNames {
	ip: string;
	nic: string;
	nsg: string;
	osDisk: string;
	vm: string;
}

/** Resource names of a node (`alch-gs-<id>-vm`, `alch-ryu-<id>-nsg`, ...). */
export function azureNames(spec: Pick<NodeSpec, "id" | "kind">): AzureNames {
	const prefix = `alch-${spec.kind === "game_server" ? "gs" : "ryu"}-${spec.id}`;
	return {
		ip: `${prefix}-ip`,
		nic: `${prefix}-nic`,
		nsg: `${prefix}-nsg`,
		osDisk: `${prefix}-osdisk`,
		vm: `${prefix}-vm`,
	};
}

/**
 * The tags of every resource of a node. Caller tags first, then the
 * operator's (`AZURE_RESOURCE_TAGS`, `AZURE_NODE_ID_TAG`), then Alchemy's
 * own: a later layer wins over an earlier tag of the same name (whatever
 * its case).
 */
export function azureNodeTags(
	config: Pick<AzureConfig, "nodeIdTag" | "resourceTags">,
	spec: Pick<NodeSpec, "id" | "kind" | "tags">
): Record<string, string> {
	const { nodeIdTag, resourceTags } = config;
	return mergeAzureTags(
		spec.tags,
		resourceTags,
		nodeIdTag ? { [nodeIdTag]: spec.id } : {},
		{
			[AZURE_MANAGED_TAG]: "true",
			"alchemy-node-id": spec.id,
			"alchemy-node-kind": spec.kind,
		}
	);
}

export interface NodeBoot {
	/** First-boot script (`customData`, base64-encoded here). */
	customData: string;
	/** The agent env lines (`userData`, base64-encoded here). */
	userData: string;
}

export const base64 = (text: string) =>
	Buffer.from(text, "utf8").toString("base64");

/** Where a resource goes and what it is tagged with. */
export interface AzurePlace {
	location: string;
	tags: Record<string, string>;
}

/** The node's own network security group (`AZURE_NODE_NSG=node`). */
export const nsgBody = (place: AzurePlace, spec: NodeSpec) => ({
	location: place.location,
	properties: { securityRules: nsgRules(spec) },
	tags: place.tags,
});

/** A static Standard public IPv4. */
export const publicIpBody = (place: AzurePlace) => ({
	location: place.location,
	properties: {
		publicIPAddressVersion: "IPv4",
		publicIPAllocationMethod: "Static",
	},
	sku: { name: "Standard", tier: "Regional" },
	tags: place.tags,
});

export interface NicParts {
	/** The node's public IP; null: none (outbound through the subnet). */
	ipId: string | null;
	/** The node's own NSG; null: none (the subnet's NSG decides). */
	nsgId: string | null;
	subnetId: string;
}

/** The NIC: in the subnet, its public IP deleted with it. */
export const nicBody = (place: AzurePlace, parts: NicParts) => ({
	location: place.location,
	properties: {
		ipConfigurations: [
			{
				name: "primary",
				properties: {
					privateIPAllocationMethod: "Dynamic",
					// The address goes with the VM, like the NIC and the disk.
					...(parts.ipId
						? {
								publicIPAddress: {
									id: parts.ipId,
									properties: { deleteOption: "Delete" },
								},
							}
						: {}),
					subnet: { id: parts.subnetId },
				},
			},
		],
		...(parts.nsgId ? { networkSecurityGroup: { id: parts.nsgId } } : {}),
	},
	tags: place.tags,
});

export interface VmParts {
	boot: NodeBoot;
	image: AzureImage;
	nicId: string;
	spec: Pick<NodeSpec, "diskGb" | "id" | "kind" | "size" | "spot">;
}

/**
 * Issue #99: the Spot settings of a VM on Spot capacity. An eviction
 * deallocates it (the disk and IP stay, so it can move to regular
 * capacity), and `maxPrice: -1` pays the Spot price up to the
 * pay-as-you-go one, so a price rise never evicts it. Empty otherwise.
 */
export function spotProperties(spec: Pick<NodeSpec, "spot">) {
	return spec.spot
		? {
				billingProfile: { maxPrice: -1 },
				evictionPolicy: "Deallocate",
				priority: "Spot",
			}
		: {};
}

const NVME_ONLY = /_v6$/;

/**
 * Issue #99: the disk controller of a size. The v6 sizes Value runs on
 * have NVMe only (Ubuntu 24.04 boots from either); others take Azure's
 * default (SCSI).
 */
export const diskController = (size: string) =>
	NVME_ONLY.test(size) ? { diskControllerType: "NVMe" } : {};

/**
 * The VM: Ubuntu from the image, a Standard SSD OS disk of `spec.diskGb`
 * (at least 32 GiB; a plan server's game data lives on it), no password,
 * an admin key nobody holds, the first-boot script and the agent env. Its
 * NIC and OS disk are deleted with it.
 */
export function vmBody(place: AzurePlace, parts: VmParts) {
	const { boot, image, nicId, spec } = parts;
	const names = azureNames(spec);
	return {
		location: place.location,
		properties: {
			...spotProperties(spec),
			diagnosticsProfile: { bootDiagnostics: { enabled: true } },
			hardwareProfile: { vmSize: spec.size },
			networkProfile: {
				networkInterfaces: [
					{
						id: nicId,
						properties: { deleteOption: "Delete", primary: true },
					},
				],
			},
			osProfile: {
				adminUsername: ADMIN_USER,
				computerName: names.vm,
				customData: base64(boot.customData),
				linuxConfiguration: {
					disablePasswordAuthentication: true,
					ssh: {
						publicKeys: [
							{
								keyData: throwawaySshPublicKey(),
								path: `/home/${ADMIN_USER}/.ssh/authorized_keys`,
							},
						],
					},
				},
			},
			storageProfile: {
				...diskController(spec.size),
				imageReference: {
					offer: image.offer,
					publisher: image.publisher,
					sku: image.sku,
					version: image.version,
				},
				osDisk: {
					createOption: "FromImage",
					deleteOption: "Delete",
					diskSizeGB: Math.max(spec.diskGb ?? OS_DISK_GB, OS_DISK_GB),
					managedDisk: { storageAccountType: "StandardSSD_LRS" },
					name: names.osDisk,
				},
			},
			userData: base64(boot.userData),
		},
		tags: place.tags,
	};
}

export interface AttachVmParts {
	/** The id of the node's existing OS disk (game data and all). */
	diskId: string;
	nicId: string;
	/** `userData` is the new agent env; there is no first boot. */
	spec: Pick<NodeSpec, "id" | "kind" | "size" | "spot">;
	userData: string;
}

/**
 * Issue #99: a VM made again around the node's existing OS disk and NIC
 * (so its data and public IP stay), on other capacity: how a Value server
 * moves from Spot to regular capacity, as Azure cannot change the
 * priority of a VM. No OS profile: the disk is already set up. The NIC
 * and disk are deleted with it again (`deleteOption: Delete`).
 */
export function attachVmBody(place: AzurePlace, parts: AttachVmParts) {
	const { diskId, nicId, spec, userData } = parts;
	const names = azureNames(spec);
	return {
		location: place.location,
		properties: {
			...spotProperties(spec),
			diagnosticsProfile: { bootDiagnostics: { enabled: true } },
			hardwareProfile: { vmSize: spec.size },
			networkProfile: {
				networkInterfaces: [
					{
						id: nicId,
						properties: { deleteOption: "Delete", primary: true },
					},
				],
			},
			storageProfile: {
				...diskController(spec.size),
				osDisk: {
					createOption: "Attach",
					deleteOption: "Delete",
					managedDisk: { id: diskId },
					name: names.osDisk,
					osType: "Linux",
				},
			},
			userData: base64(userData),
		},
		tags: place.tags,
	};
}
