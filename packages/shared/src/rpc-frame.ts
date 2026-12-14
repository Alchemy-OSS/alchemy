import { z } from "zod";

/**
 * The `rpc` frame the control plane sends an agent. `requestId` is the
 * `x-request-id` of the API request that made the call (absent for calls
 * the control plane starts itself), so agent log lines match API log lines.
 */
export const RpcFrameSchema = z.object({
	id: z.string(),
	method: z.string(),
	params: z.unknown(),
	requestId: z.string().max(64).optional(),
	type: z.literal("rpc"),
});
