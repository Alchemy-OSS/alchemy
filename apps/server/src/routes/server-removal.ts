import { GameServer } from "@alchemy/db/models/game-server.model";
import { OWNER_ACCESS } from "@alchemy/shared/permissions";
import type { Context } from "hono";
import { isValidObjectId } from "mongoose";

import { type ServerContext, serverFor } from "../services/access";
import type { AppDeps, AppEnv } from "../types";
import { isOperator } from "./account";

/**
 * The server a `DELETE /api/servers/:id` is for: one the caller may delete,
 * or, for an Alchemy admin signed in on the website, any record whose
 * machine was deleted outside Alchemy (the fleet page's Remove button).
 */
export async function serverToDelete(
	c: Context<AppEnv, "/:id">,
	{ config, staffSignIn }: Pick<AppDeps, "config" | "staffSignIn">
): Promise<Pick<ServerContext, "access" | "server">> {
	const id = c.req.param("id");
	if (
		isOperator(config, c.var.user) &&
		!c.var.principal?.keyId &&
		isValidObjectId(id)
	) {
		const gone = await GameServer.findOne({
			_id: id,
			machineGoneAt: { $ne: null },
			status: { $ne: "deleted" },
		}).exec();
		if (gone) {
			await staffSignIn.assertCritical(c.var, `DELETE ${c.req.path}`);
			return { access: OWNER_ACCESS, server: gone };
		}
	}
	return await serverFor(c, "delete");
}
