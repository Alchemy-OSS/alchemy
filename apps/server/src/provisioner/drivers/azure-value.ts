import type { GameServerValueCapacity } from "@alchemy/db/models/game-server.model";
import { valueOfferFor } from "@alchemy/shared/value-tier";

import { createLogger, errorMessage } from "../../lib/logger";
import { type SpotFailureKind, spotFailureKind } from "../../nodes/azure-spot";
import type { AzureVms } from "../../nodes/azure-vm";
import type { NodeSpec } from "../../nodes/node-spec";
import type {
	ValueCapacity,
	ValueEventKind,
} from "../../services/value-capacity";
import type { DriverContext, DriverServer } from "./types";

const log = createLogger("azure-value");

/**
 * Issue #99: the Value side of the Azure driver. A Value server's VM runs
 * on the capacity its record names (`valueCapacity`): a Spot size, or the
 * offer's regular size once Azure refused Spot or took it back. A refusal
 * or an eviction moves the server to regular capacity for good; the
 * customer keeps the Value price (billing reads `capacityTier`, never the
 * size).
 */

/** The part of {@link ValueCapacity} the driver reports refusals to. */
export type ValueRecorder = Pick<ValueCapacity, "record">;

/** The server's Value capacity; null for a server that is not Value. */
export function valueCapacityOf(
	server: Pick<DriverServer, "capacityTier" | "valueCapacity">
): GameServerValueCapacity | null {
	return server.capacityTier === "value" ? (server.valueCapacity ?? null) : null;
}

/** A Value server's node: its stored size, on Spot while its source is Spot. */
export function valueNodeSpec(
	server: Pick<DriverServer, "capacityTier" | "valueCapacity">,
	spec: NodeSpec
): NodeSpec {
	const capacity = valueCapacityOf(server);
	return capacity
		? { ...spec, size: capacity.size, spot: capacity.source === "azure-spot" }
		: spec;
}

/** The record of a Value server moved to the offer's regular size. */
export function regularCapacity(
	server: Pick<DriverServer, "capacityTier" | "planId" | "valueCapacity">,
	kind: ValueEventKind,
	now: Date
): GameServerValueCapacity {
	const offer = valueOfferFor(server.planId);
	const before = valueCapacityOf(server);
	if (!(offer && before)) {
		throw new Error(`Server plan ${server.planId} has no Value offer`);
	}
	const evicted = kind === "eviction";
	return {
		evictedAt: evicted ? now : before.evictedAt,
		evictions: before.evictions + (evicted ? 1 : 0),
		size: offer.regularSize,
		source: "azure-regular",
	};
}

const REASON: Readonly<Record<SpotFailureKind, string>> = {
	capacity: "Azure has no spare capacity of this size there right now",
	policy: "an Azure Policy refused the spare-capacity size",
	quota: "the spare-capacity quota is used up",
};

/**
 * A Spot write the driver can fall back from: the refusal is recorded
 * (Value pauses there, see `VALUE_PAUSE_MS`), the server's record moves to
 * regular capacity, and the regular node is returned. Any other error, or
 * one of a node that is not on Spot, is thrown again.
 */
export async function fallBackToRegular(
	ctx: Pick<DriverContext, "log" | "server" | "updateServer">,
	spec: NodeSpec,
	error: unknown,
	value: ValueRecorder | null | undefined
): Promise<NodeSpec> {
	const kind = spec.spot ? spotFailureKind(error) : null;
	if (!kind) {
		throw error;
	}
	const capacity = regularCapacity(ctx.server, kind, new Date());
	ctx.log(
		`Azure: ${REASON[kind]}; this Value server runs on standard capacity (${capacity.size}) instead, at the same price.`
	);
	await value
		?.record(spec.region ?? "", spec.size, kind)
		.catch((recordError) =>
			log.warn("Value refusal not recorded", {
				error: errorMessage(recordError),
			})
		);
	await ctx.updateServer({ valueCapacity: capacity });
	return { ...spec, size: capacity.size, spot: false };
}

/**
 * The VM of a Value server exists: when its record says regular capacity
 * (an eviction was handled, or a refusal) and the VM is still a Spot VM,
 * it is moved there with the job's agent env and true is returned (the
 * move starts it). A VM on regular capacity whose record still says Spot
 * (a move whose record was not saved) gets its record fixed.
 */
export async function moveValueVm(
	ctx: Pick<DriverContext, "log" | "server" | "updateServer">,
	vms: Pick<AzureVms, "spot">,
	spec: NodeSpec,
	userData: string
): Promise<boolean> {
	if (!valueCapacityOf(ctx.server)) {
		return false;
	}
	const onSpot = await vms.spot.isSpot(spec);
	if (onSpot && !spec.spot) {
		ctx.log(
			`Azure: moving this Value server to standard capacity (${spec.size}); its disk, address and price stay...`
		);
		await vms.spot.move(spec, { userData });
		return true;
	}
	if (onSpot === false && spec.spot) {
		await ctx.updateServer({
			valueCapacity: regularCapacity(ctx.server, "capacity", new Date()),
		});
	}
	return false;
}
