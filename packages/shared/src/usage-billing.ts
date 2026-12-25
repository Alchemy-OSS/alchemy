import { z } from "zod";

import {
	ADDON_METER_STATES,
	addonMeterHourlyCents,
	STATIC_IP_ADDON as CATALOG_STATIC_IP_ADDON,
} from "./addons";
import type { Plan } from "./plans";

// ---------------------------------------------------------------------------
// Static IP add-on and usage billing (v5 B2, H3)
// ---------------------------------------------------------------------------

/**
 * v5 B2: the Floating IPv4 is an opt-in add-on. With it the server keeps
 * one IPv4 across hibernate/wake and plan changes, and wake-on-connect is
 * possible (the IP moves to the zone's waker while hibernated). Without
 * it the stack runs with `GS_STABLE_IP=false`: no Floating IP, the
 * connect address may change on every wake (DNS names follow it), and
 * `autoWake` cannot be enabled.
 *
 * Defined in the add-on catalog (`@alchemy/shared/addons`), re-exported
 * here for existing imports.
 */
export const STATIC_IP_ADDON = CATALOG_STATIC_IP_ADDON;

/** v5: usage-mode invoices are at least this much per month (USD cents). */
export const USAGE_MINIMUM_MONTHLY_CENTS = 300;

/**
 * v5: Polar event carrying a usage account's monthly shortfall
 * (`metadata.cents`, the minimum minus metered usage). Polar prices it with a
 * meter summing `metadata.cents` at $0.01 per unit; no separate Polar minimum.
 */
export const USAGE_MINIMUM_EVENT_NAME = "gameserver.minimum";

/**
 * v5 H3: Hetzner bills every started hour of a VM, and each wake creates a
 * new VM, so a VM's running time is billed in whole hours of at least 60
 * minutes.
 */
export const MIN_BILLED_RUNNING_MINUTES_PER_VM = 60;

/**
 * Running minutes billed for one VM lifetime (create → delete): rounded up
 * to whole hours, at least {@link MIN_BILLED_RUNNING_MINUTES_PER_VM}.
 * 10 → 60, 60 → 60, 70 → 120. Zero or negative lifetimes bill nothing.
 */
export function billedRunningMinutes(vmLifetimeMinutes: number): number {
	if (!(vmLifetimeMinutes > 0)) {
		return 0;
	}
	const hours = Math.ceil(
		vmLifetimeMinutes / MIN_BILLED_RUNNING_MINUTES_PER_VM
	);
	return Math.max(1, hours) * MIN_BILLED_RUNNING_MINUTES_PER_VM;
}

/** v5 H3: idle auto-hibernate fires this many minutes before a billed hour ends. */
export const HIBERNATE_BEFORE_HOUR_END_MINUTES = 5;

/**
 * v5 H3: when idle auto-hibernate should fire, in minutes since the VM's
 * `vmCreatedAt`: the first `k × 60 − 5` (k ≥ 1) at or after
 * `idleExpiredAtMinutes` (the minute the idle timeout ran out), so a
 * started hour that is paid anyway is used up. 10 → 55, 55 → 55, 56 → 115.
 * A manual hibernate stays immediate.
 *
 * A server that needs more than those 5 minutes (a long backup before sleep)
 * passes `leadMinutes`: it fires that long before the end of the same hour,
 * but never before the idle timeout ran out. 10 with a lead of 12 → 48,
 * 50 with a lead of 12 → 50.
 */
export function idleHibernateAtMinutes(
	idleExpiredAtMinutes: number,
	leadMinutes = HIBERNATE_BEFORE_HOUR_END_MINUTES
): number {
	const expiredAt = Math.max(0, idleExpiredAtMinutes);
	const hour = MIN_BILLED_RUNNING_MINUTES_PER_VM;
	const k = Math.max(
		1,
		Math.ceil((expiredAt + HIBERNATE_BEFORE_HOUR_END_MINUTES) / hour)
	);
	const lead = Math.max(HIBERNATE_BEFORE_HOUR_END_MINUTES, leadMinutes);
	return Math.min(
		k * hour - HIBERNATE_BEFORE_HOUR_END_MINUTES,
		Math.max(expiredAt, k * hour - lead)
	);
}

/**
 * Usage meter states: `running` / `hibernated`, plus one per add-on from
 * the catalog, metered in parallel (v5 B2: `static_ip`, every minute the
 * Floating IP exists).
 */
export const UsageMeterStateSchema = z.enum([
	"running",
	"hibernated",
	...ADDON_METER_STATES,
]);
export type UsageMeterState = z.infer<typeof UsageMeterStateSchema>;

/** Hourly usage price of a meter state, in USD cents. */
export function usageRateCents(plan: Plan, state: UsageMeterState): number {
	switch (state) {
		case "running":
			return plan.priceHourlyCents;
		case "hibernated":
			return plan.priceHibernatedHourlyCents;
		default:
			// Add-on states (`static_ip`, add-ons paid with the plan): hourly price per unit.
			return addonMeterHourlyCents(state);
	}
}

/** Price per minute for a Polar meter (cents / 60), as Polar's meter needs it. */
export function pricePerMinuteCents(hourlyCents: number): number {
	return hourlyCents / 60;
}

/** Monthly subscription price of a server: plan plus the add-on when on. */
export function subscriptionMonthlyCents(
	plan: Plan,
	options: { staticIp: boolean }
): number {
	return (
		plan.priceMonthlyCents +
		(options.staticIp ? STATIC_IP_ADDON.priceMonthlyCents : 0)
	);
}
