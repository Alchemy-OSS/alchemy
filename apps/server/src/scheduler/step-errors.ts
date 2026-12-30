import { toApiHttpError } from "../lib/errors";
import { RpcError } from "../tunnel/rpc";

/** A schedule step failed: the run ends as `failed` with this message. */
export class StepFailure extends Error {}

/** v8: ends the run as `skipped` (no failure alert) instead of failed. */
export class StepSkipped extends Error {}

/** Why a step failed, in the words of the run log. */
export function describeError(error: unknown): string {
	if (error instanceof RpcError && error.code === "agent_offline") {
		return "Server is not running";
	}
	if (error instanceof Error && error.message) {
		return error.message;
	}
	return toApiHttpError(error).message;
}
