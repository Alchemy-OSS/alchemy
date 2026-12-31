import { isIP } from "node:net";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import { WakerNode } from "@alchemy/db/models/waker-node.model";
import { millicreditsToCredits } from "@alchemy/shared/credits";
import {
	FLEX_MONTHLY_ALTERNATIVE,
	type FlexState,
	type FlexStatusDto,
	flexBreakEvenHours,
	flexCapMc,
	flexSuggestsMonthly,
} from "@alchemy/shared/flex";

import { ApiHttpError, conflict } from "../lib/errors";
import { ovhGameDnsFor } from "../provisioner/drivers/ovh-game-dns";
import { logActivity } from "../services/activity";
import { queueHibernate } from "../services/power";
import { findUser } from "../services/users";
import type { AppDeps } from "../types";
import { FlexBilling, type FlexWallet } from "./billing";
import type { FlexDnsOptions } from "./driver";
import {
	confirmedPaidUntil,
	flexIdleMinutes,
	flexOf,
	flexSizeOf,
	hourConfirmed,
	inMonth,
} from "./ledger";
import { FLEX_CREDIT_OUT_REASON, FlexMeter } from "./meter";
import { createFlexNotifier } from "./notify";
import { type FlexStore, MongoFlexStore } from "./store";

/** Flex plans of this API (issue #117): the hour billing, its meter, the panel's card. */
export interface FlexService {
	billing: FlexBilling;
	/** The DNS of Flex servers on paid hosts; null without a DNS zone. */
	dnsFor: (
		resolveWaker: (location: string, serverId: string) => Promise<string | null>
	) => FlexDnsOptions | null;
	meter: FlexMeter;
	/** Pays a Flex server's first hour before it starts (402 without credit). */
	payFirstHour: (
		server: Pick<GameServerDoc, "_id" | "billing">
	) => Promise<void>;
	/** The panel's Flex card of a Flex server. */
	status: (server: GameServerDoc) => Promise<FlexStatusDto>;
	store: FlexStore;
}

export type FlexDeps = Pick<
	AppDeps,
	"config" | "email" | "hub" | "queue" | "store"
> & { wallet: FlexWallet };

const WAKING = new Set(["queued", "provisioning", "installing", "waking"]);

/** Awake, asleep or on the way up, as the Flex card shows it. */
export function flexStateOf(server: Pick<GameServerDoc, "status">): FlexState {
	if (WAKING.has(server.status)) {
		return "waking";
	}
	return server.status === "active" || server.status === "unreachable"
		? "awake"
		: "sleeping";
}

const cents = (mc: number): number =>
	Math.round(millicreditsToCredits(mc) * 100) / 100;

/** The IPv4 of a waker (its own address, which it calls the API from). */
async function wakerIpv4(serverId: string): Promise<string | null> {
	const node = await WakerNode.findOne({ hetznerServerId: serverId })
		.lean()
		.exec();
	const ip = node?.remoteIp ?? "";
	return isIP(ip) === 4 ? ip : null;
}

export function createFlex(deps: FlexDeps): FlexService {
	const store = new MongoFlexStore(deps.store);
	const billing = new FlexBilling({ store, wallet: deps.wallet });
	const notify = createFlexNotifier({
		activity: logActivity,
		email: deps.email,
		hub: deps.hub,
		ownerEmail: async (userId) => (await findUser(userId))?.email ?? null,
		webUrl: deps.config.publicWebUrl,
	});
	const meter = new FlexMeter({
		billing,
		notify,
		sleep: async (serverId) => {
			const server = await deps.store.findById(serverId);
			if (server) {
				await queueHibernate(deps, server, null, {
					message: "Out of credit: the Flex server goes to sleep",
					reason: FLEX_CREDIT_OUT_REASON,
				});
			}
		},
		store,
	});
	return {
		billing,
		dnsFor(resolveWaker) {
			const dns = ovhGameDnsFor(deps.config);
			return dns
				? {
						dns,
						flag: (serverId, flags) => store.flag(serverId, flags),
						waker: async (location, serverId) => {
							const id = await resolveWaker(location, serverId);
							const ip = id ? await wakerIpv4(id) : null;
							return id && ip ? { ip, serverId: id } : null;
						},
					}
				: null;
		},
		meter,
		async payFirstHour(server) {
			if (!flexOf(server)) {
				return;
			}
			const outcome = await billing.payFirstHour(server._id.toString());
			if (outcome.kind === "refused") {
				throw new ApiHttpError(
					outcome.code === "credits_empty" ? 402 : 503,
					outcome.code,
					outcome.message
				);
			}
			if (outcome.kind === "busy") {
				throw conflict(
					"The Flex hours of this server are being updated; try again",
					"invalid_state"
				);
			}
		},
		async status(server) {
			const flex = flexOf(server);
			const size = flex ? flexSizeOf(flex) : null;
			if (!(flex && size)) {
				throw conflict("This server is not a Flex server", "invalid_state");
			}
			const now = new Date();
			const month = inMonth(flex, now);
			const spendable = await billing.spendableMc(server.userId);
			const breakEvenHours = flexBreakEvenHours(size);
			return {
				capCents: size.capCents,
				capReached: month.chargedMc >= flexCapMc(size),
				chargedCents: cents(month.chargedMc),
				creditCents: spendable === null ? null : cents(spendable),
				hoursThisMonth: month.hours,
				idleMinutes: flexIdleMinutes(server.autoHibernate?.idleMinutes),
				memoryGb: size.memoryGb,
				month: month.month,
				paidUntil: hourConfirmed(flex, now)
					? (confirmedPaidUntil(flex)?.toISOString() ?? null)
					: null,
				priceCentsPerHour: size.priceCentsPerHour,
				sizeId: size.id,
				state: flexStateOf(server),
				suggestion:
					breakEvenHours !== null && flexSuggestsMonthly(size, month.hours)
						? {
								breakEvenHours,
								name: FLEX_MONTHLY_ALTERNATIVE.name,
								priceCents: FLEX_MONTHLY_ALTERNATIVE.priceCents,
							}
						: null,
			};
		},
		store,
	};
}
