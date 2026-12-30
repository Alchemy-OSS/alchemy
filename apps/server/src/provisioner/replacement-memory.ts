/**
 * The memory of a replacement machine, for the owner's status text: it has
 * the plan's memory, never the extra memory add-on (not billed meanwhile).
 */
export function replacementMemory(server: {
	planAddons?: { extraMemoryGb?: number | null } | null;
}): string {
	return (server.planAddons?.extraMemoryGb ?? 0) > 0
		? "with your plan's memory. Your extra memory is not billed until the server is back on its usual machine"
		: "with the same memory";
}
