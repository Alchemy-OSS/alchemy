import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { CreateServerInputSchema } from "@alchemy/shared/api";
import type { GameDefinition } from "@alchemy/shared/games";
import type { Plan } from "@alchemy/shared/plans";
import type { z } from "zod";

import { logActivity } from "../services/activity";

type CreateInput = z.infer<typeof CreateServerInputSchema>;

/** Activity of a create (and of the EULA accepted with it, v5 B7). */
export async function logCreated(
	server: GameServerDoc,
	game: GameDefinition,
	plan: Plan,
	input: Pick<CreateInput, "location" | "staticIp" | "trial">,
	userId: string
): Promise<void> {
	const serverId = server._id.toString();
	await logActivity({
		message: `Server "${server.name}" created (${game.shortName}, ${input.trial ? "free trial" : plan.name}, ${input.location}${input.staticIp && !input.trial ? ", Static IP" : ""})`,
		serverId,
		type: "server.created",
		userId,
	});
	if (game.eula) {
		await logActivity({
			message: `${game.eula.name} accepted`,
			metadata: { url: game.eula.url },
			serverId,
			type: "server.eula_accepted",
			userId,
		});
	}
}
