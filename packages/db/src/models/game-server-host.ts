import type { PaidHostProvider } from "@alchemy/shared/paid-hosts";
import mongoose from "mongoose";

import {
	type GameServerTransferFields,
	gameServerTransferPaths,
} from "./game-server-transfer";

const { Schema } = mongoose;

/**
 * Fields of `game-server.model.ts` kept in sibling files (the model is at
 * its size limit): the paid host (issue #115) and the ownership transfer
 * fields of `game-server-transfer.ts`.
 */

/**
 * Issue #115: the host a paid server was placed on at checkout (Hetzner
 * Cloud in the EU, OVH VPS when Hetzner is out of stock). Its machine is
 * created by the deploy job a cleared payment queues, never before.
 */
export interface GameServerHost {
	/** The provider's location (Hetzner `fsn1`, ...). */
	location: string;
	placedAt: Date;
	provider: PaidHostProvider;
}

export interface GameServerHostFields {
	/** Null or absent: the platform's own cloud (`PROVISIONER_DRIVER`). */
	host?: GameServerHost | null;
}

/** The sibling fields of `GameServerFields`. */
export type GameServerSiblingFields = GameServerHostFields &
	GameServerTransferFields;

/** Schema paths of {@link GameServerSiblingFields}. */
export const gameServerSiblingPaths = {
	...gameServerTransferPaths,
	host: { default: null, type: Schema.Types.Mixed },
};
