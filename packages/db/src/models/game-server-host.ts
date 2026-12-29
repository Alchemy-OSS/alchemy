import type { CustomImageFields } from "@alchemy/shared/custom-image";
import type { PaidHostProvider } from "@alchemy/shared/paid-hosts";
import mongoose from "mongoose";

import {
	type GameServerAccountEventFields,
	gameServerAccountEventPaths,
} from "./game-server-account-events";
import {
	type GameServerPartnerFields,
	gameServerPartnerPaths,
} from "./game-server-partner";
import {
	type GameServerPlanStorageFields,
	gameServerPlanStoragePaths,
} from "./game-server-plan-storage";
import {
	type GameServerTransferFields,
	gameServerTransferPaths,
} from "./game-server-transfer";

const { Schema } = mongoose;

/**
 * Fields of `game-server.model.ts` kept in sibling files (the model is at
 * its size limit): the paid host (issue #115), the container image of a
 * bring-your-own game (issue #24), the ownership transfer
 * fields of `game-server-transfer.ts`, the partner checkout fields of
 * `game-server-partner.ts` (issue #105) and the extra storage of a monthly
 * plan (`game-server-plan-storage.ts`, issue #82).
 */

/**
 * Issue #115: the host a paid server was placed on at checkout (Hetzner
 * Cloud in the EU, OVH VPS when Hetzner is out of stock). Its machine is
 * created by the deploy job a cleared payment queues, never before.
 */
export interface GameServerHost {
	/** The provider's location (Hetzner `fsn1`, OVH datacenter `SYD`, ...). */
	location: string;
	/** Issue #116: the OVH VPS order of the server; absent before its checkout. */
	ovhVps?: GameServerOvhVps | null;
	placedAt: Date;
	provider: PaidHostProvider;
}

/**
 * The one OVH VPS order of a paid server. `cartId` is stored before the
 * checkout: from then on an order may exist, so no second one is placed.
 */
export interface GameServerOvhVps {
	cartId: string;
	/** The driver set it to end with its paid month (a lapse); a start renews it. */
	ending?: boolean;
	/** sha256 (base64) of the VPS's SSH host key, pinned at the install. */
	hostKey?: string | null;
	/** The agent was installed on it (the first start rebuilds the VPS). */
	installed?: boolean;
	orderId: number | null;
	/** The VPS (`vps-….vps.ovh.net`) once the order is delivered. */
	serviceName: string | null;
}

export interface GameServerHostFields {
	/** Null or absent: the platform's own cloud (`PROVISIONER_DRIVER`). */
	host?: GameServerHost | null;
}

export interface GameServerCreateFields {
	/** Hash of the create request `idempotencyKey` came with (#89 N2). */
	idempotencyHash?: string;
}

export interface GameServerCustomImageFields {
	/** Null or absent: the image of the game definition. */
	customImage?: CustomImageFields | null;
}

/** The sibling fields of `GameServerFields`. */
export type GameServerSiblingFields = GameServerAccountEventFields &
	GameServerCreateFields &
	GameServerCustomImageFields &
	GameServerHostFields &
	GameServerPartnerFields &
	GameServerPlanStorageFields &
	GameServerTransferFields;

/** Schema paths of {@link GameServerSiblingFields}. */
export const gameServerSiblingPaths = {
	...gameServerAccountEventPaths,
	...gameServerPartnerPaths,
	...gameServerPlanStoragePaths,
	...gameServerTransferPaths,
	customImage: { default: null, type: Schema.Types.Mixed },
	host: { default: null, type: Schema.Types.Mixed },
	idempotencyHash: { type: String },
};
