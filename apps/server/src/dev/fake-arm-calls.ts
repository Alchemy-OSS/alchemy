import { ArmError, type ArmRequest } from "../nodes/arm-client";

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

/** A JSON answer. */
export const json = (
	status: number,
	body: unknown,
	headers?: Record<string, string>
) =>
	new Response(JSON.stringify(body), {
		headers: { "content-type": "application/json", ...headers },
		status,
	});

/** An error as ARM answers it. */
export const armErrorResponse = (error: unknown): Response => {
	if (error instanceof ArmError) {
		return json(error.status, {
			error: { code: error.code, message: error.message },
		});
	}
	const message = error instanceof Error ? error.message : String(error);
	return json(400, { error: { code: message, message } });
};

/** An operation as ARM polls it: running at first, then done with its output. */
export const operationState = (seen: number, output: unknown) => ({
	...(seen > 0 && output ? { properties: { output } } : {}),
	status: seen === 0 ? "InProgress" : "Succeeded",
});

/** The instance view of a VM in a power state. */
export const instanceView = (state: string) => ({
	statuses: [
		{ code: "ProvisioningState/succeeded" },
		{ code: `PowerState/${state}` },
	],
});

/** The answer to a call that the role of the test app does not cover. */
export const outsideGroup = (method: string, path: string) =>
	new ArmError(
		403,
		"AuthorizationFailed",
		`The client does not have authorization to perform ${method} over scope ${path}`
	);
