import { generateKeyPairSync } from "node:crypto";

import type { AzureConfig } from "../config-azure";
import type { ArmClient } from "./arm-client";
import type { NodeSpec } from "./node-spec";

/**
 * The Azure resources of one node, created and removed through ARM
 * ({@link ArmClient}): a network security group with the node's ports, a
 * static Standard public IPv4, a NIC in the configured subnet and the VM
 * (Ubuntu, OS disk deleted with it). Names derive from the node id, so
 * every call is idempotent and nothing but the id has to be stored.
 */

export const NETWORK_API_VERSION = "2024-05-01";
export const COMPUTE_API_VERSION = "2024-07-01";
/** Managed disks have their own API versions. */
export const DISK_API_VERSION = "2024-03-02";

/** Tag every node resource carries (Infra's budget sweep and cleanup find them by it). */
export const AZURE_MANAGED_TAG = "alchemy-managed";
const ADMIN_USER = "alchemy";
/** First NSG rule priority (Azure: 100 to 4096, lower wins). */
const FIRST_RULE_PRIORITY = 1000;
const ICMP_RULE_PRIORITY = 4000;
/** The top bit of an SSH mpint's first byte (set = negative, so a zero byte is prepended). */
const SIGN_BIT = 0x80;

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

interface NsgRule {
	name: string;
	properties: Record<string, unknown>;
}

/** The node's inbound rules: one per port (first one wins), plus ICMP (ping, PMTU). */
export function nsgRules(spec: Pick<NodeSpec, "ports">): NsgRule[] {
	const seen = new Set<string>();
	const ports = spec.ports.filter((port) => {
		const key = `${port.protocol}/${port.port}`;
		const fresh = !seen.has(key);
		seen.add(key);
		return fresh;
	});
	const rules: NsgRule[] = ports.map((port, index) => ({
		name: `in-${port.protocol}-${port.port}`,
		properties: {
			access: "Allow",
			destinationAddressPrefix: "*",
			destinationPortRange: String(port.port),
			direction: "Inbound",
			priority: FIRST_RULE_PRIORITY + index * 10,
			protocol: port.protocol === "tcp" ? "Tcp" : "Udp",
			sourcePortRange: "*",
			...(port.sources && port.sources.length > 0
				? { sourceAddressPrefixes: port.sources }
				: { sourceAddressPrefix: "*" }),
		},
	}));
	rules.push({
		name: "in-icmp",
		properties: {
			access: "Allow",
			destinationAddressPrefix: "*",
			destinationPortRange: "*",
			direction: "Inbound",
			priority: ICMP_RULE_PRIORITY,
			protocol: "Icmp",
			sourceAddressPrefix: "*",
			sourcePortRange: "*",
		},
	});
	return rules;
}

/**
 * A fresh RSA public key in OpenSSH form. Azure requires an admin key on a
 * Linux VM; its private half is never kept, so nobody logs in with it
 * (operator break-glass keys, GS_SSH_KEYS, go to root through cloud-init).
 */
export function throwawaySshPublicKey(): string {
	const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
	const jwk = publicKey.export({ format: "jwk" }) as { e: string; n: string };
	const field = (bytes: Buffer) => {
		const length = Buffer.alloc(4);
		length.writeUInt32BE(bytes.length);
		return Buffer.concat([length, bytes]);
	};
	/** An SSH mpint: big-endian, a leading zero when the top bit is set. */
	const mpint = (base64url: string) => {
		const raw = Buffer.from(base64url, "base64url");
		const negative = (raw[0] ?? 0) >= SIGN_BIT;
		return field(negative ? Buffer.concat([Buffer.alloc(1), raw]) : raw);
	};
	const blob = Buffer.concat([
		field(Buffer.from("ssh-rsa")),
		mpint(jwk.e),
		mpint(jwk.n),
	]);
	return `ssh-rsa ${blob.toString("base64")} alchemy-node-throwaway`;
}

export interface NodeBoot {
	/** First-boot script (`customData`, base64-encoded here). */
	customData: string;
	/** The agent env lines (`userData`, base64-encoded here). */
	userData: string;
}

const base64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

/** ARM operations on the resources of nodes, in one resource group. */
export class AzureVms {
	private readonly arm: ArmClient;
	private readonly config: AzureConfig;

	constructor(arm: ArmClient, config: AzureConfig) {
		this.arm = arm;
		this.config = config;
	}

	private group(): string {
		const { resourceGroup, subscriptionId } = this.config;
		return `/subscriptions/${subscriptionId}/resourceGroups/${resourceGroup}`;
	}

	private networkPath(type: string, name: string): string {
		return `${this.group()}/providers/Microsoft.Network/${type}/${name}`;
	}

	private vmPath(spec: Pick<NodeSpec, "id" | "kind">): string {
		return `${this.group()}/providers/Microsoft.Compute/virtualMachines/${azureNames(spec).vm}`;
	}

	private tags(spec: Pick<NodeSpec, "id" | "kind">): Record<string, string> {
		return {
			[AZURE_MANAGED_TAG]: "true",
			"alchemy-node-id": spec.id,
			"alchemy-node-kind": spec.kind,
		};
	}

	/** Create or update the node's NSG (its rules are the node's ports). */
	async ensureNsg(spec: NodeSpec): Promise<string> {
		const path = this.networkPath(
			"networkSecurityGroups",
			azureNames(spec).nsg
		);
		await this.arm.call({
			apiVersion: NETWORK_API_VERSION,
			body: {
				location: this.config.location,
				properties: { securityRules: nsgRules(spec) },
				tags: this.tags(spec),
			},
			method: "PUT",
			path,
		});
		return path;
	}

	private async ensurePublicIp(spec: NodeSpec): Promise<string> {
		const path = this.networkPath("publicIPAddresses", azureNames(spec).ip);
		await this.arm.call({
			apiVersion: NETWORK_API_VERSION,
			body: {
				location: this.config.location,
				properties: {
					publicIPAddressVersion: "IPv4",
					publicIPAllocationMethod: "Static",
				},
				sku: { name: "Standard", tier: "Regional" },
				tags: this.tags(spec),
			},
			method: "PUT",
			path,
		});
		return path;
	}

	private async ensureNic(
		spec: NodeSpec,
		nsgId: string,
		ipId: string
	): Promise<string> {
		const path = this.networkPath("networkInterfaces", azureNames(spec).nic);
		await this.arm.call({
			apiVersion: NETWORK_API_VERSION,
			body: {
				location: this.config.location,
				properties: {
					ipConfigurations: [
						{
							name: "primary",
							properties: {
								privateIPAllocationMethod: "Dynamic",
								publicIPAddress: { id: ipId },
								subnet: { id: this.config.subnetId },
							},
						},
					],
					networkSecurityGroup: { id: nsgId },
				},
				tags: this.tags(spec),
			},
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

	/** Create the network resources and the VM; resolves once it is provisioned. */
	async create(spec: NodeSpec, boot: NodeBoot): Promise<void> {
		const nsgId = await this.ensureNsg(spec);
		const ipId = await this.ensurePublicIp(spec);
		const nicId = await this.ensureNic(spec, nsgId, ipId);
		const names = azureNames(spec);
		const { image } = this.config;
		await this.arm.call({
			apiVersion: COMPUTE_API_VERSION,
			body: {
				location: this.config.location,
				properties: {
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
						imageReference: {
							offer: image.offer,
							publisher: image.publisher,
							sku: image.sku,
							version: image.version,
						},
						osDisk: {
							createOption: "FromImage",
							deleteOption: "Delete",
							managedDisk: { storageAccountType: "StandardSSD_LRS" },
							name: names.osDisk,
						},
					},
					userData: base64(boot.userData),
				},
				tags: this.tags(spec),
			},
			method: "PUT",
			path: this.vmPath(spec),
		});
	}

	/** Replace the agent env the VM reads at its next agent start. */
	async setUserData(spec: NodeSpec, userData: string): Promise<void> {
		await this.arm.call({
			apiVersion: COMPUTE_API_VERSION,
			body: { properties: { userData: base64(userData) } },
			method: "PATCH",
			path: this.vmPath(spec),
		});
	}

	private async action(
		spec: Pick<NodeSpec, "id" | "kind">,
		name: "deallocate" | "powerOff" | "restart" | "start"
	): Promise<void> {
		await this.arm.call({
			apiVersion: COMPUTE_API_VERSION,
			method: "POST",
			path: `${this.vmPath(spec)}/${name}`,
		});
	}

	start(spec: Pick<NodeSpec, "id" | "kind">): Promise<void> {
		return this.action(spec, "start");
	}

	/** Reboot (the agent restarts and reads the new userData). */
	restart(spec: Pick<NodeSpec, "id" | "kind">): Promise<void> {
		return this.action(spec, "restart");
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
	 * Delete everything of the node: the VM (its OS disk and NIC go with
	 * it), then whatever is left (a NIC or disk of a half-created node), the
	 * public IP and the NSG. Each step tolerates what is already gone.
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
