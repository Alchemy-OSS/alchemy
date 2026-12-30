import { toGameServerDto } from "@alchemy/db/dto";
import { isObjectIdString } from "@alchemy/db/ids";
import {
	GameServer,
	type GameServerDoc,
	type GameServerFields,
} from "@alchemy/db/models/game-server.model";
import type { GameServerDto } from "@alchemy/shared/api";
import type { ServerAccess } from "@alchemy/shared/permissions";
import type { QueryFilter, UpdateQuery } from "mongoose";

import { offeredAddonIds, serverAddons } from "../addons";
import type { AddonConfig } from "../addons/types";
import { currentActor } from "../lib/actor-context";
import { dtoForCurrentClient } from "../lib/client-capabilities";
import { withoutOwnerBilling } from "../lib/member-server";
import type { ServerBus } from "../realtime/bus";

/**
 * All GameServer mutations that should reach open panels go through here so
 * a `server` frame is broadcast with the fresh DTO.
 */
export class ServerStore {
	private readonly bus: ServerBus;
	private readonly dnsZone: string | null;
	private readonly agentBuildId: string | null;
	/** Platform add-on settings (the plan type reason of `addons`). */
	private readonly addonConfig: AddonConfig | undefined;
	/** Add-ons the platform sells; null leaves `addons` out of the DTO. */
	private readonly offeredAddons: readonly string[] | null;

	constructor(
		bus: ServerBus,
		options: {
			/** Platform settings that decide which add-ons are sold (`GameServerDto.addons`). */
			addonConfig?: AddonConfig;
			agentBuildId?: string | null;
			dnsZone: string | null;
		}
	) {
		this.bus = bus;
		this.dnsZone = options.dnsZone;
		this.agentBuildId = options.agentBuildId ?? null;
		this.addonConfig = options.addonConfig;
		this.offeredAddons = options.addonConfig
			? offeredAddonIds(options.addonConfig)
			: null;
	}

	/**
	 * Public DTO as seen with `access` (default: the owner's), mapped for
	 * the calling client (v5: pre-v5 clients never see v5 plan ids). A
	 * member gets it without the owner's billing; a scoped API key of the
	 * owner also has the role "member", so the account decides.
	 */
	toDto(
		server:
			| GameServerDoc
			| (GameServerFields & { _id: { toString: () => string } }),
		access?: ServerAccess
	): GameServerDto {
		const dto = this.fullDto(server, access);
		const isOwner =
			!access ||
			access.role === "owner" ||
			currentActor()?.userId === server.userId;
		return dtoForCurrentClient(isOwner ? dto : withoutOwnerBilling(dto));
	}

	/** The unmapped DTO (bus frames; each socket maps it for its client). */
	fullDto(
		server:
			| GameServerDoc
			| (GameServerFields & { _id: { toString: () => string } }),
		access?: ServerAccess
	): GameServerDto {
		const dto = toGameServerDto(server, {
			access,
			agentBuildId: this.agentBuildId,
			dnsZone: this.dnsZone,
		});
		if (this.offeredAddons === null) {
			return dto;
		}
		return {
			...dto,
			addons: serverAddons(server, this.offeredAddons, this.addonConfig),
		};
	}

	findById(id: string): Promise<GameServerDoc | null> {
		if (!isObjectIdString(id)) {
			return Promise.resolve(null);
		}
		return GameServer.findById(id).exec();
	}

	/** Atomic update; returns the updated doc (null when the filter did not match). */
	async update(
		id: string,
		update: UpdateQuery<GameServerFields>,
		extraFilter: QueryFilter<GameServerFields> = {}
	): Promise<GameServerDoc | null> {
		if (!isObjectIdString(id)) {
			return null;
		}
		const doc = await GameServer.findOneAndUpdate(
			{ _id: id, ...extraFilter },
			update,
			{
				returnDocument: "after",
			}
		).exec();
		if (doc) {
			this.publish(doc);
		}
		return doc;
	}

	publish(doc: GameServerDoc): void {
		this.bus.publish(doc._id.toString(), {
			server: this.fullDto(doc),
			type: "server",
		});
	}
}
