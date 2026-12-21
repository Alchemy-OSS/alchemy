import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { WakeResponse, WakerAssignment } from "@alchemy/shared/waker";

import { toApiHttpError } from "../lib/errors";
import { flexOf } from "./ledger";

/**
 * The names a sleeping Flex server is joined by (issue #49): its DNS
 * points at the waker's own address, so the waker routes the join by the
 * host the Minecraft Java handshake names, not by a Floating IP.
 */
export function flexAssignment(
	server: Pick<GameServerDoc, "billing">
): Pick<WakerAssignment, "hostnames"> {
	const hostnames = flexOf(server)?.wakeHostnames ?? [];
	return hostnames.length > 0 ? { hostnames } : {};
}

/**
 * A wake that could not be queued: a Flex hour the owner's credit cannot
 * pay is answered as a billing refusal (the waker shows its text).
 */
export function wakeFailure(error: unknown): WakeResponse {
	const failure = toApiHttpError(error);
	return {
		message: failure.message,
		...(failure.code === "credits_empty" ? { reason: "billing" as const } : {}),
		status: "rejected",
	};
}
