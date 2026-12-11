/**
 * The ARM side of the `Azure.VirtualMachine` resource (./azure-vm-resource.ts):
 * its props, the names and paths of the four Azure resources behind one VM
 * (network security group, public IPv4, NIC, VM) and the JSON body of each.
 * Pure: nothing here talks to Azure. Self-contained (no Alchemy app types)
 * so the resource can move upstream as it is.
 */

export const AZURE_NETWORK_API_VERSION = "2024-05-01";
export const AZURE_COMPUTE_API_VERSION = "2024-07-01";
export const AZURE_DISK_API_VERSION = "2024-03-02";

/** A Marketplace image. */
export interface AzureVmImage {
	offer: string;
	publisher: string;
	sku: string;
	/** Default `latest`. */
	version?: string;
}

/** Ubuntu 24.04 LTS (x64). */
export const UBUNTU_2404: AzureVmImage = {
	offer: "ubuntu-24_04-lts",
	publisher: "Canonical",
	sku: "server",
	version: "latest",
};

/** One inbound rule of the VM's own network security group. */
export interface AzureInboundRule {
	/** A port (`25565`) or a range (`27015-27030`). */
	ports: string;
	/** `Tcp`, `Udp` or `*`. */
	protocol: "*" | "Tcp" | "Udp";
	/** Source prefixes; default anywhere (`*`). */
	sources?: string[];
}

export type AzureOsDiskType =
	| "Premium_LRS"
	| "StandardSSD_LRS"
	| "Standard_LRS";

export interface VirtualMachineProps {
	/** Default `azureuser`. */
	adminUsername?: string;
	/** First-boot cloud-init (`customData`); changing it replaces the VM. */
	customData?: string;
	/** Default Ubuntu 24.04 LTS. */
	image?: AzureVmImage;
	/** Inbound rules of the VM's own NSG; everything else inbound is denied. */
	inboundRules?: AzureInboundRule[];
	/** Azure region (`eastasia`). */
	location: string;
	/** VM name (1-64 chars); the NSG, IP, NIC and disk are `<name>-nsg`, ... */
	name: string;
	/** OS disk size in GiB; default 32 (Ubuntu images are 30). */
	osDiskGb?: number;
	/** Default `StandardSSD_LRS`. */
	osDiskType?: AzureOsDiskType;
	/** A static Standard public IPv4; default true. */
	publicIp?: boolean;
	resourceGroup: string;
	/** VM size (`Standard_B2als_v2`). Changed in place (Azure restarts the VM). */
	size: string;
	/** OpenSSH public key of the admin user (no password is ever set). */
	sshPublicKey: string;
	/** Subnet the NIC joins (full resource id). */
	subnetId: string;
	/** User tags (Alchemy adds its ownership tags). */
	tags?: Record<string, string>;
	/** `userData` the VM can read at any boot; changed in place. */
	userData?: string;
}

export interface VirtualMachineAttributes {
	/** ARM resource id of the VM. */
	id: string;
	location: string;
	name: string;
	nicId: string;
	nsgId: string;
	/** `running`, `deallocated`, ... (`PowerState/<state>`); null when unknown. */
	powerState: string | null;
	privateIpv4: string | null;
	publicIpId: string | null;
	publicIpv4: string | null;
	resourceGroup: string;
	size: string;
	/** User tags (Alchemy's ownership tags stripped). */
	tags: Record<string, string>;
	/** Azure's unique VM id (survives nothing: a replaced VM has a new one). */
	vmId: string;
}

export interface AzureVmNames {
	disk: string;
	ip: string;
	nic: string;
	nsg: string;
	vm: string;
}

export const azureVmNames = (name: string): AzureVmNames => ({
	disk: `${name}-osdisk`,
	ip: `${name}-ip`,
	nic: `${name}-nic`,
	nsg: `${name}-nsg`,
	vm: name,
});

/** Paths (from `/subscriptions/...`) of the VM's resources. */
export function azureVmPaths(
	subscriptionId: string,
	resourceGroup: string,
	name: string
) {
	const group = `/subscriptions/${subscriptionId}/resourceGroups/${resourceGroup}/providers`;
	const names = azureVmNames(name);
	return {
		disk: `${group}/Microsoft.Compute/disks/${names.disk}`,
		ip: `${group}/Microsoft.Network/publicIPAddresses/${names.ip}`,
		nic: `${group}/Microsoft.Network/networkInterfaces/${names.nic}`,
		nsg: `${group}/Microsoft.Network/networkSecurityGroups/${names.nsg}`,
		vm: `${group}/Microsoft.Compute/virtualMachines/${names.vm}`,
	};
}

const base64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

/** NSG rules: each inbound rule allowed (priority 100 up), the rest denied. */
export const nsgRulesOf = (rules: readonly AzureInboundRule[]) =>
	rules.map((rule, index) => ({
		name: `in-${index + 1}-${rule.protocol === "*" ? "any" : rule.protocol.toLowerCase()}-${rule.ports.replace("-", "to")}`,
		properties: {
			access: "Allow",
			destinationAddressPrefix: "*",
			destinationPortRange: rule.ports,
			direction: "Inbound",
			priority: 100 + index,
			protocol: rule.protocol,
			sourcePortRange: "*",
			...(rule.sources?.length
				? { sourceAddressPrefixes: rule.sources }
				: { sourceAddressPrefix: "*" }),
		},
	}));

export const nsgBody = (
	props: VirtualMachineProps,
	tags: Record<string, string>
) => ({
	location: props.location,
	properties: { securityRules: nsgRulesOf(props.inboundRules ?? []) },
	tags,
});

export const publicIpBody = (
	props: VirtualMachineProps,
	tags: Record<string, string>
) => ({
	location: props.location,
	properties: {
		publicIPAddressVersion: "IPv4",
		publicIPAllocationMethod: "Static",
	},
	sku: { name: "Standard", tier: "Regional" },
	tags,
});

export const nicBody = (
	props: VirtualMachineProps,
	tags: Record<string, string>,
	ids: { ip: string | null; nsg: string }
) => ({
	location: props.location,
	properties: {
		ipConfigurations: [
			{
				name: "primary",
				properties: {
					privateIPAllocationMethod: "Dynamic",
					...(ids.ip ? { publicIPAddress: { id: ids.ip } } : {}),
					subnet: { id: props.subnetId },
				},
			},
		],
		networkSecurityGroup: { id: ids.nsg },
	},
	tags,
});

/** The VM: key-only login, its NIC and OS disk are its own (deleted with it). */
export function vmBody(
	props: VirtualMachineProps,
	tags: Record<string, string>,
	nicId: string
) {
	const image = props.image ?? UBUNTU_2404;
	const admin = props.adminUsername ?? "azureuser";
	const names = azureVmNames(props.name);
	return {
		location: props.location,
		properties: {
			diagnosticsProfile: { bootDiagnostics: { enabled: true } },
			hardwareProfile: { vmSize: props.size },
			networkProfile: {
				networkInterfaces: [
					{ id: nicId, properties: { deleteOption: "Delete", primary: true } },
				],
			},
			osProfile: {
				adminUsername: admin,
				computerName: props.name,
				...(props.customData ? { customData: base64(props.customData) } : {}),
				linuxConfiguration: {
					disablePasswordAuthentication: true,
					ssh: {
						publicKeys: [
							{
								keyData: props.sshPublicKey,
								path: `/home/${admin}/.ssh/authorized_keys`,
							},
						],
					},
				},
			},
			storageProfile: {
				imageReference: {
					offer: image.offer,
					publisher: image.publisher,
					sku: image.sku,
					version: image.version ?? "latest",
				},
				osDisk: {
					createOption: "FromImage",
					deleteOption: "Delete",
					diskSizeGB: props.osDiskGb ?? 32,
					managedDisk: {
						storageAccountType: props.osDiskType ?? "StandardSSD_LRS",
					},
					name: names.disk,
				},
			},
			...(props.userData === undefined
				? {}
				: { userData: base64(props.userData) }),
		},
		tags,
	};
}

/** What can change on a live VM: its size, its userData and its tags. */
export const vmPatchBody = (
	props: VirtualMachineProps,
	tags: Record<string, string>
) => ({
	properties: {
		hardwareProfile: { vmSize: props.size },
		userData: base64(props.userData ?? ""),
	},
	tags,
});

/** Props whose change needs a new VM (the names collide: delete first). */
export const REPLACE_PROPS = [
	"name",
	"resourceGroup",
	"location",
	"subnetId",
	"image",
	"adminUsername",
	"sshPublicKey",
	"customData",
	"publicIp",
	"osDiskGb",
	"osDiskType",
] as const satisfies readonly (keyof VirtualMachineProps)[];

/** Props changed on the live VM and its NSG. */
export const UPDATE_PROPS = [
	"size",
	"userData",
	"inboundRules",
	"tags",
] as const satisfies readonly (keyof VirtualMachineProps)[];
