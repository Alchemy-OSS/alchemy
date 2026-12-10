/**
 * Usage meters of the add-ons paid with the plan that have no switch
 * handler (`./addons` keeps the two handler add-ons, Static IP and extra
 * storage, with their own meter states).
 *
 * With usage billing every add-on paid with the plan is a line on the
 * same Polar invoice as the server: the API server sends one
 * `gameserver.runtime` event per add-on and bucket, whose `minutes` count
 * unit-minutes (2 databases for 60 minutes: 120) under the add-on's
 * `metadata.state`. Polar meters filter on these states and the usage
 * record fields are named after `recordKey`: never rename one.
 *
 * This file imports nothing, so `./addons` can read it without an import
 * cycle.
 */

/** A server add-on billed per unit-minute in the server's usage buckets. */
export interface ServerAddonMeter {
	/** Catalog id (`./addon-catalog`). */
	id: string;
	/** `metadata.state` of its `gameserver.runtime` events. */
	meterState: string;
	/**
	 * Usage record fields `minutes<recordKey>`, `reportedMinutes<recordKey>`
	 * and `inflightMinutes<recordKey>`.
	 */
	recordKey: string;
}

/**
 * Server add-ons without a switch handler, in catalog order. Their
 * billable count is the server record's `addonUnits.<id>`.
 */
export const SERVER_ADDON_METERS = [
	{
		id: "database-mysql",
		meterState: "database_mysql",
		recordKey: "DatabaseMysql",
	},
	{
		id: "database-postgres",
		meterState: "database_postgres",
		recordKey: "DatabasePostgres",
	},
	{
		id: "database-redis",
		meterState: "database_redis",
		recordKey: "DatabaseRedis",
	},
	{ id: "website", meterState: "website", recordKey: "Website" },
	{
		id: "backup-storage",
		meterState: "backup_storage",
		recordKey: "BackupStorage",
	},
	{ id: "discord-bot", meterState: "discord_bot", recordKey: "DiscordBot" },
	{ id: "voice-mumble", meterState: "voice_mumble", recordKey: "VoiceMumble" },
] as const satisfies readonly ServerAddonMeter[];

/**
 * Plan add-ons (`./plan-addons`) billed per unit-minute in the server's
 * usage buckets: extra memory, per GB and minute while a VM runs. Not in
 * the add-ons catalog, so kept apart from {@link SERVER_ADDON_METERS}.
 */
export const PLAN_ADDON_METERS = [
	{ id: "extra-memory", meterState: "extra_memory", recordKey: "ExtraMemory" },
] as const satisfies readonly ServerAddonMeter[];

/** Record keys of the server and plan add-on meters (usage record field names). */
export type ServerAddonRecordKey =
	| (typeof PLAN_ADDON_METERS)[number]["recordKey"]
	| (typeof SERVER_ADDON_METERS)[number]["recordKey"];

/**
 * Account add-ons billed per unit-minute on the account's own usage
 * invoice (no server): their events carry the account as the customer and
 * an empty `serverId`.
 */
export const ACCOUNT_ADDON_METERS = [
	{ id: "priority-support", meterState: "priority_support" },
] as const satisfies readonly Omit<ServerAddonMeter, "recordKey">[];

/** Meter state of an add-on without a switch handler. */
export type ResourceAddonMeterState =
	| (typeof ACCOUNT_ADDON_METERS)[number]["meterState"]
	| (typeof PLAN_ADDON_METERS)[number]["meterState"]
	| (typeof SERVER_ADDON_METERS)[number]["meterState"];

/**
 * Meter states of every add-on without a switch handler (for
 * `UsageMeterStateSchema`); new states go last (existing Polar meters).
 */
export const RESOURCE_ADDON_METER_STATES: readonly ResourceAddonMeterState[] = [
	...SERVER_ADDON_METERS.map((meter) => meter.meterState),
	...ACCOUNT_ADDON_METERS.map((meter) => meter.meterState),
	...PLAN_ADDON_METERS.map((meter) => meter.meterState),
];

/** The server add-on meter of a catalog id, if it has one. */
export function serverAddonMeter(id: string): ServerAddonMeter | undefined {
	return SERVER_ADDON_METERS.find((meter) => meter.id === id);
}

/** The account add-on meter of a catalog id, if it has one. */
export function accountAddonMeter(
	id: string
): Omit<ServerAddonMeter, "recordKey"> | undefined {
	return ACCOUNT_ADDON_METERS.find((meter) => meter.id === id);
}

/** The three usage record fields of a record key (`minutes<key>` first). */
export function usageRecordFieldNames(recordKey: string): {
	inflight: string;
	minutes: string;
	reported: string;
} {
	return {
		inflight: `inflightMinutes${recordKey}`,
		minutes: `minutes${recordKey}`,
		reported: `reportedMinutes${recordKey}`,
	};
}
