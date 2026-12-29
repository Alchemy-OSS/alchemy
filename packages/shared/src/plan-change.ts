import type { GameDefinition } from "./games";
import { planServerTypeIn } from "./hetzner-offers";
import { LOCATIONS, type LocationId } from "./locations";
import { isV9PlanId } from "./plan-ids";
import { type Plan, planBillableIn, planSupportsGame } from "./plans";
import { withArticle } from "./words";

/** Plan changes (F6): which moves are allowed, and what they change. */

export type PlanChangeErrorCode =
	| "same_plan"
	/** v5 B1: the target plan is not sold any more (moving away from one is allowed). */
	| "not_sellable"
	| "unsupported_game"
	| "unavailable_in_location"
	/** Issue #99: a Value server keeps its plan (its price is the Value offer's). */
	| "value_tier"
	| "volume_shrink";

export type PlanChangeCheck =
	| {
			/**
			 * v5 B1: a move from a non-sellable plan to its `successorPlanId`
			 * whose Volume is smaller: allowed, the server keeps its larger
			 * Volume (the deploy floors the size). Absent otherwise.
			 */
			keepsLargerVolume?: true;
			ok: true;
			/** The VM's server type changes (the VM is replaced on the next deploy). */
			serverTypeChanges: boolean;
			/** The Volume grows (in place; done while hibernated). */
			volumeGrows: boolean;
	  }
	| { code: PlanChangeErrorCode; message: string; ok: false };

/**
 * Validate a plan change (F6): the target plan must be sellable (v5 B1),
 * run the game, be sold in the server's location at a price billing can
 * charge ({@link planBillableIn}), and must not shrink the
 * data Volume (Hetzner Volumes can only grow; a smaller size would replace
 * it and lose data). Exception: the free move from a retired plan to its
 * `successorPlanId` keeps the larger Volume (`keepsLargerVolume`). No move
 * to a v9 plan: those run on other hosts, picked for a new server only.
 * `currentVolumeGb` is the size actually provisioned (>= current plan's
 * volumeGb when a GS_VOLUME_GB floor was used).
 */
export function validatePlanChange(input: {
	current: Plan;
	currentVolumeGb?: number;
	game: GameDefinition;
	location: LocationId;
	target: Plan;
}): PlanChangeCheck {
	const { current, game, location, target } = input;
	const currentVolumeGb = Math.max(
		current.volumeGb,
		input.currentVolumeGb ?? 0
	);
	if (current.id === target.id) {
		return {
			code: "same_plan",
			message: `The server is already on ${target.name}`,
			ok: false,
		};
	}
	if (!target.sellable) {
		return {
			code: "not_sellable",
			message: `${target.name} is no longer offered`,
			ok: false,
		};
	}
	if (isV9PlanId(target.id)) {
		return {
			code: "not_sellable",
			message: `${target.name} runs on other machines: deploy a new server to use it`,
			ok: false,
		};
	}
	if (!planSupportsGame(target, game)) {
		return {
			code: "unsupported_game",
			message: `${target.name} does not have enough memory or disk for ${game.name}`,
			ok: false,
		};
	}
	if (!planBillableIn(target, location)) {
		return {
			code: "unavailable_in_location",
			message: `${target.name} is not available in ${LOCATIONS[location].city}`,
			ok: false,
		};
	}
	const successorMove = current.successorPlanId === target.id;
	const serverTypeChanges =
		planServerTypeIn(target, location) !== planServerTypeIn(current, location);
	if (target.volumeGb < currentVolumeGb && successorMove) {
		return {
			keepsLargerVolume: true,
			ok: true,
			serverTypeChanges,
			volumeGrows: false,
		};
	}
	if (target.volumeGb < currentVolumeGb) {
		return {
			code: "volume_shrink",
			message: `${target.name} has ${withArticle(target.volumeGb)} GB volume; your data volume is ${currentVolumeGb} GB and volumes cannot shrink`,
			ok: false,
		};
	}
	return {
		ok: true,
		serverTypeChanges,
		volumeGrows: target.volumeGb > currentVolumeGb,
	};
}
