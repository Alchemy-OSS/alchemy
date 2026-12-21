import { z } from "zod";

import { CreateServerInputSchema } from "./api";
import { creditsToMillicredits } from "./credits";
import { type LocationId, priceZoneOf } from "./locations";
import type { PlanId } from "./plans";

/**
 * Flex plans (issue #117, prices decided on #4): the server sleeps when
 * nobody plays (backup, then the machine is deleted so the host stops
 * billing) and wakes on join (#49) or from the panel. Every hour is paid
 * from prepaid credit (#80, 1 credit = 1 US cent) before it runs; once a
 * month's charges reach the size's cap, the rest of that month is free.
 */

/** Hosts a Flex server runs on: Hetzner Cloud CX (EU), OVH Public Cloud (US, SG). */
export const FLEX_HOSTS = ["hetzner-cloud", "ovh-public-cloud"] as const;
export type FlexHost = (typeof FLEX_HOSTS)[number];

export const FLEX_SIZE_IDS = [
	"flex-4-eu",
	"flex-8-eu",
	"flex-16-eu",
	"flex-8-ovh",
] as const;
export const FlexSizeIdSchema = z.enum(FLEX_SIZE_IDS);
export type FlexSizeId = z.infer<typeof FlexSizeIdSchema>;

export interface FlexSize {
	/** Cap of one calendar month (UTC) in US cents: hours past it are free. */
	capCents: number;
	host: FlexHost;
	id: FlexSizeId;
	memoryGb: number;
	/** The always-on plan with the same memory (its game limits and catalog entry). */
	planId: PlanId;
	/** Price of one hour in US cents (fractional: 2.5 = $0.025). */
	priceCentsPerHour: number;
	/** Price zones it is sold in. */
	priceZones: readonly ("eu" | "sin" | "us")[];
	/** The host's machine type (Hetzner server type, OVH flavor). */
	serverType: string;
}

/** The decided table (pricing decision 21 Dec 2026, "Flex"). */
export const FLEX_SIZES: Record<FlexSizeId, FlexSize> = {
	"flex-4-eu": {
		capCents: 1199,
		host: "hetzner-cloud",
		id: "flex-4-eu",
		memoryGb: 4,
		planId: "spark",
		priceCentsPerHour: 2.5,
		priceZones: ["eu"],
		serverType: "cx23",
	},
	"flex-8-eu": {
		capCents: 1999,
		host: "hetzner-cloud",
		id: "flex-8-eu",
		memoryGb: 8,
		planId: "ember",
		priceCentsPerHour: 4,
		priceZones: ["eu"],
		serverType: "cx33",
	},
	"flex-8-ovh": {
		capCents: 4499,
		host: "ovh-public-cloud",
		id: "flex-8-ovh",
		memoryGb: 8,
		planId: "ember",
		priceCentsPerHour: 8,
		priceZones: ["us", "sin"],
		serverType: "d2-8",
	},
	"flex-16-eu": {
		capCents: 3999,
		host: "hetzner-cloud",
		id: "flex-16-eu",
		memoryGb: 16,
		planId: "blaze",
		priceCentsPerHour: 7,
		priceZones: ["eu"],
		serverType: "cx43",
	},
};

export const FLEX_SIZE_LIST: FlexSize[] = FLEX_SIZE_IDS.map(
	(id) => FLEX_SIZES[id]
);

/** Idle minutes before a Flex server sleeps (per server, within these limits). */
export const FLEX_IDLE_MINUTES = { default: 15, max: 120, min: 5 } as const;

/** Always-on Medium (8 GB, same price everywhere): what the panel suggests. */
export const FLEX_MONTHLY_ALTERNATIVE = {
	name: "Medium",
	planId: "ember",
	priceCents: 1999,
} as const;

/** One hour in milliseconds (the unit Flex charges). */
export const FLEX_HOUR_MS = 60 * 60_000;
/** The next hour is charged this long before the paid one ends. */
export const FLEX_CHARGE_AHEAD_MS = 2 * 60_000;
/** The owner is warned when credit covers fewer than this many more hours. */
export const FLEX_LOW_CREDIT_HOURS = 2;

/** A size's hourly price in millicredits (1 credit = 1 cent). */
export function flexHourMc(size: Pick<FlexSize, "priceCentsPerHour">): number {
	return creditsToMillicredits(size.priceCentsPerHour);
}

/** A size's monthly cap in millicredits. */
export function flexCapMc(size: Pick<FlexSize, "capCents">): number {
	return creditsToMillicredits(size.capCents);
}

/**
 * What the next hour costs after `chargedMc` this month: the hourly price,
 * less once the cap is near, nothing once it is reached.
 */
export function flexHourChargeMc(
	size: Pick<FlexSize, "capCents" | "priceCentsPerHour">,
	chargedMc: number
): number {
	return Math.max(
		0,
		Math.min(flexHourMc(size), flexCapMc(size) - Math.max(0, chargedMc))
	);
}

/** The Flex sizes sold in `location` (EU: Hetzner sizes; US, Singapore: OVH). */
export function flexSizesFor(location: LocationId): FlexSize[] {
	const zone = priceZoneOf(location).id;
	return FLEX_SIZE_LIST.filter((size) => size.priceZones.includes(zone));
}

export function isFlexSizeId(value: unknown): value is FlexSizeId {
	return FlexSizeIdSchema.safeParse(value).success;
}

/**
 * Hours a month past which always-on Medium (8 GB, $19.99 everywhere)
 * costs less: 250 for the 8 GB size outside the EU. Null in the EU, where
 * the 8 GB cap is Medium's price and the other sizes differ in memory.
 */
export function flexBreakEvenHours(
	size: Pick<FlexSize, "capCents" | "priceCentsPerHour" | "priceZones">
): number | null {
	if (
		size.priceZones.includes("eu") ||
		size.capCents <= FLEX_MONTHLY_ALTERNATIVE.priceCents
	) {
		return null;
	}
	return Math.ceil(
		FLEX_MONTHLY_ALTERNATIVE.priceCents / size.priceCentsPerHour
	);
}

/** Whether the panel suggests always-on Medium after `hours` this month. */
export function flexSuggestsMonthly(
	size: Pick<FlexSize, "capCents" | "priceCentsPerHour" | "priceZones">,
	hours: number
): boolean {
	const breakEven = flexBreakEvenHours(size);
	return breakEven !== null && hours >= breakEven;
}

/** UTC calendar month of `date` (`2026-12`): the cap's period. */
export function flexMonth(date: Date): string {
	return date.toISOString().slice(0, 7);
}

export const FlexStateSchema = z.enum(["awake", "sleeping", "waking"]);
export type FlexState = z.infer<typeof FlexStateSchema>;

/** `GET /api/servers/:id/flex`: the Flex card of the panel. */
export const FlexStatusDtoSchema = z.object({
	capCents: z.number(),
	capReached: z.boolean(),
	/** Charged this month in US cents (credits). */
	chargedCents: z.number(),
	/** Credits the owner may still spend; null with billing off or unknown. */
	creditCents: z.number().nullable(),
	hoursThisMonth: z.number().int().min(0),
	idleMinutes: z.number().int(),
	memoryGb: z.number(),
	month: z.string(),
	/** End of the hour already paid; null while asleep with nothing paid ahead. */
	paidUntil: z.string().nullable(),
	priceCentsPerHour: z.number(),
	sizeId: FlexSizeIdSchema,
	state: FlexStateSchema,
	/** Set when always-on Medium would cost less than this month's Flex hours. */
	suggestion: z
		.object({
			breakEvenHours: z.number(),
			name: z.string(),
			priceCents: z.number(),
		})
		.nullable(),
});
export type FlexStatusDto = z.infer<typeof FlexStatusDtoSchema>;

/**
 * `POST /api/flex/servers`: a new Flex server. The size picks the plan
 * (memory) and the host; no Static IP, no trial: the address stays the same
 * through sleep and wake on its own.
 */
export const FlexCreateInputSchema = CreateServerInputSchema.pick({
	acceptEula: true,
	gameId: true,
	location: true,
	name: true,
	variables: true,
}).extend({ sizeId: FlexSizeIdSchema });
export type FlexCreateInput = z.infer<typeof FlexCreateInputSchema>;

/** `PATCH /api/servers/:id/flex`: minutes without players before it sleeps. */
export const FlexSettingsInputSchema = z.object({
	idleMinutes: z
		.number()
		.int()
		.min(FLEX_IDLE_MINUTES.min)
		.max(FLEX_IDLE_MINUTES.max),
});
export type FlexSettingsInput = z.infer<typeof FlexSettingsInputSchema>;
