import type { ArmRequest } from "../nodes/arm-client";

const GROUP_PATH = /^\/subscriptions\/[^/]+\/resourceGroups\/[^/]+$/i;

/** The short form of a call, for asserting order: `PUT nsg alch-ryu-x-nsg`, `GET group`. */
export function describeCall(request: ArmRequest): string {
	if (GROUP_PATH.test(request.path)) {
		return `${request.method} group`;
	}
	const parts = request.path.split("/");
	const kinds: Record<string, string> = {
		disks: "disk",
		networkInterfaces: "nic",
		networkSecurityGroups: "nsg",
		publicIPAddresses: "ip",
		virtualMachines: "vm",
	};
	const typeIndex = parts.findIndex((part) => part in kinds);
	const kind = kinds[parts[typeIndex] ?? ""] ?? "?";
	const rest = parts.slice(typeIndex + 1).join("/");
	return `${request.method} ${kind} ${rest}`;
}
