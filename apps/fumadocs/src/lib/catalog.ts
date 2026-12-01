/**
 * Docs tables generated from the shared catalog (v5 M13), so a repricing or
 * a new game variable shows up in the docs without hand edits. Pure
 * functions only: the MDX components in `@/components/catalog` render them.
 */
import { ACCOUNT_DELETION_GRACE_DAYS } from "@alchemy/shared/account-deletion";
import {
  ACTIVITY_IP_RETENTION_DAYS,
  AUDIT_CSV_MAX_ROWS,
  AUDIT_PAGE_MAX,
  BACKUP_CODE_COUNT,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_RESET_TOKEN_TTL_SECONDS,
  TRUSTED_DEVICE_DAYS,
} from "@alchemy/shared/account-security";
import {
  CAPACITY_ALERT_RATIO,
  CAPACITY_REFUSE_RATIO,
} from "@alchemy/shared/availability";
import { MIN_SELLABLE_MARGIN } from "@alchemy/shared/economics";
import {
  type GameDefinition,
  type GameVariable,
  getGame,
} from "@alchemy/shared/games";
import { LEGAL_VERSION } from "@alchemy/shared/legal";
import { SLACK_SECTION_MAX_CHARS } from "@alchemy/shared/notifications";
import {
  PLATFORM_ALERT_CHECK_INTERVAL_MS,
  PLATFORM_ALERT_REPEAT_MS,
  PLATFORM_STATUS_CACHE_SECONDS,
  STATUS_HISTORY_DAYS,
  WAKE_SOURCES,
  WAKE_TO_READY_BUCKETS_SECONDS,
} from "@alchemy/shared/observability";
import {
  formatCents,
  gameMemoryMb,
  getPlan,
  LOCATION_LIST,
  type LocationId,
  type LocationInfo,
  MIN_BILLED_RUNNING_MINUTES_PER_VM,
  PLAN_LIST,
  type Plan,
  PRICE_ZONE_LIST,
  type PriceZoneId,
  planPricesInZone,
  planSupportsGame,
  priceZoneOf,
  SELLABLE_PLAN_LIST,
  STATIC_IP_ADDON,
  serverTypeIn,
  TRIAL,
  USAGE_MINIMUM_MONTHLY_CENTS,
} from "@alchemy/shared/plans";

const MB_PER_GB = 1024;
const PERCENT = 100;

/** "1.9¢", "10¢", "0.35¢": hourly rates are fractions of a cent. */
export function formatHourlyCents(cents: number): string {
  const rounded = Math.round(cents * PERCENT) / PERCENT;
  return `${rounded}¢`;
}

/** "4 GB", "0.5 GB". */
export function formatMemoryGb(memoryMb: number): string {
  const gb = Math.round((memoryMb / MB_PER_GB) * 10) / 10;
  return `${gb} GB`;
}

/** "10%". */
export function formatPercent(ratio: number): string {
  return `${Math.round(ratio * PERCENT)}%`;
}

/** Which plans a plan table lists. */
export type PlanSelection = "sellable" | "retired" | "all";

export function selectPlans(selection: PlanSelection): Plan[] {
  switch (selection) {
    case "retired":
      return PLAN_LIST.filter((plan) => !plan.sellable);
    case "all":
      return PLAN_LIST;
    default:
      return SELLABLE_PLAN_LIST;
  }
}

export interface PlanRow {
  cpu: string;
  hibernated: string;
  id: string;
  locations: string;
  memory: string;
  monthly: string;
  name: string;
  /** Where the plan runs on another server type: "cpx21 in ash, hil", or "". */
  regionalServerTypes: string;
  running: string;
  serverType: string;
  /** "Sold" or "Existing servers only (move to Blaze for free)". */
  status: string;
  volume: string;
}

/**
 * The plan's other server types by location (`serverTypeIn`), e.g. the US
 * first CPX generation: "cpx21 in ash, hil". Empty when it runs on one type.
 */
function regionalServerTypes(plan: Plan): string {
  const byType = new Map<string, LocationId[]>();
  for (const location of plan.locations) {
    const type = serverTypeIn(plan, location);
    if (type !== plan.hetznerServerType) {
      byType.set(type, [...(byType.get(type) ?? []), location]);
    }
  }
  return [...byType]
    .map(([type, locations]) => `${type} in ${locations.join(", ")}`)
    .join("; ");
}

export function planRow(plan: Plan): PlanRow {
  const successor = plan.successorPlanId
    ? getPlan(plan.successorPlanId)
    : undefined;
  let status = "Sold";
  if (!plan.sellable) {
    status = successor
      ? `Existing servers only (free move to ${successor.name})`
      : "Existing servers only";
  }
  return {
    cpu: `${plan.vcpu} ${plan.dedicatedCpu ? "dedicated" : "shared"}`,
    hibernated: formatHourlyCents(plan.priceHibernatedHourlyCents),
    id: plan.id,
    locations: plan.locations.join(", "),
    memory: formatMemoryGb(plan.memoryMb),
    monthly: formatCents(plan.priceMonthlyCents),
    name: plan.name,
    regionalServerTypes: regionalServerTypes(plan),
    running: formatHourlyCents(plan.priceHourlyCents),
    serverType: plan.hetznerServerType,
    status,
    volume: `${plan.volumeGb} GB`,
  };
}

export interface LocationRow {
  city: string;
  code: LocationId;
  country: string;
  /** The price zone whose prices the location charges ("Europe"). */
  priceZone: string;
  zone: string;
}

export function locationRows(
  locations: readonly LocationInfo[] = LOCATION_LIST,
): LocationRow[] {
  return locations.map((location) => ({
    city: location.city,
    code: location.id,
    country: location.country,
    priceZone: priceZoneOf(location.id).name,
    zone: location.networkZone,
  }));
}

export interface ZonePrices {
  hibernated: string;
  monthly: string;
  running: string;
}

export interface ZonePriceRow {
  id: string;
  name: string;
  prices: Record<PriceZoneId, ZonePrices>;
}

/** The price zones, Europe first, as table columns: name and locations. */
export const PRICE_ZONE_COLUMNS = PRICE_ZONE_LIST.map((zone) => ({
  id: zone.id,
  locations: zone.locations.join(", "),
  name: zone.name,
}));

/**
 * Every plan on sale with its prices in every price zone, from
 * `planPricesInZone` (the one accessor of the zone prices).
 */
export function zonePriceRows(
  plans: readonly Plan[] = SELLABLE_PLAN_LIST,
): ZonePriceRow[] {
  return plans.map((plan) => {
    const prices = {} as Record<PriceZoneId, ZonePrices>;
    for (const zone of PRICE_ZONE_LIST) {
      const zonePrices = planPricesInZone(plan, zone.id);
      prices[zone.id] = {
        hibernated: formatHourlyCents(zonePrices.priceHibernatedHourlyCents),
        monthly: formatCents(zonePrices.priceMonthlyCents),
        running: formatHourlyCents(zonePrices.priceHourlyCents),
      };
    }
    return { id: plan.id, name: plan.name, prices };
  });
}

export interface VariableRow {
  defaultValue: string;
  key: string;
  label: string;
  notes: string;
}

function variableNotes(variable: GameVariable): string {
  const notes: string[] = [];
  if (variable.requiredForPublicPlay) {
    notes.push("Required for internet play");
  }
  if (variable.type === "secret") {
    notes.push("Secret");
  }
  if (variable.generate) {
    notes.push("Generated when the server is created");
  }
  if (variable.group === "modpack") {
    notes.push("Mods tab (modpacks)");
  }
  if (variable.group === "workshop") {
    notes.push("Mods tab (Steam Workshop)");
  }
  if (variable.userEditable === false) {
    notes.push("Read only");
  }
  if (variable.options && variable.options.length > 0) {
    notes.push(`One of: ${variable.options.join(", ")}`);
  }
  if (variable.description) {
    notes.push(variable.description);
  }
  return notes.join(". ");
}

export function variableRows(game: GameDefinition): VariableRow[] {
  return game.variables.map((variable) => {
    let defaultValue = variable.default || "(empty)";
    if (variable.generate) {
      defaultValue = "(generated)";
    }
    return {
      defaultValue,
      key: variable.key,
      label: variable.label,
      notes: variableNotes(variable),
    };
  });
}

export interface FactRow {
  label: string;
  value: string;
}

/** Plans (sellable, cheapest first) that can run a game. */
export function sellablePlansFor(game: GameDefinition): Plan[] {
  return SELLABLE_PLAN_LIST.filter((plan) => planSupportsGame(plan, game));
}

export function gameFactRows(game: GameDefinition): FactRow[] {
  const recommended = getPlan(game.recommendedPlan);
  const plans = sellablePlansFor(game)
    .map((plan) => plan.name)
    .join(", ");
  const rows: FactRow[] = [
    { label: "Image", value: game.imageTag },
    {
      label: "Recommended plan",
      value: recommended?.name ?? game.recommendedPlan,
    },
    { label: "Plans that run it", value: plans || "none" },
    { label: "Minimum game memory", value: formatMemoryGb(game.minMemoryMb) },
    { label: "Install size", value: `about ${game.installSizeGb} GB` },
    { label: "Data path in container", value: game.dataMountPath },
    { label: "Stop command", value: game.stopCommand },
    {
      label: "Player count",
      value:
        {
          a2s: "Steam A2S query (used by auto-hibernate)",
          minecraft: "Server List Ping (used by auto-hibernate)",
          none: "not reported (no auto-hibernate)",
        }[game.query] ?? game.query,
    },
  ];
  if (game.firstBootMinutes) {
    rows.push({
      label: "First boot",
      value: `up to about ${game.firstBootMinutes} minutes (download included)`,
    });
  }
  if (game.eula) {
    rows.push({
      label: "License",
      value: `${game.eula.name} must be accepted before the server starts`,
    });
  }
  return rows;
}

/** Game memory a plan hands to a game, e.g. for "how much heap do I get". */
export function planGameMemory(plan: Plan): string {
  return formatMemoryGb(gameMemoryMb(plan));
}

export function requireGame(id: string): GameDefinition {
  const game = getGame(id);
  if (!game) {
    throw new Error(`Unknown game id in docs: ${id}`);
  }
  return game;
}

/**
 * Named values prose can embed with `<Fact name="…" />`, so numbers in the
 * text follow the shared constants.
 */
const SECONDS_PER_HOUR = 3600;
const MS_PER_SECOND = 1000;
const MS_PER_HOUR = SECONDS_PER_HOUR * MS_PER_SECOND;
const numberFormat = new Intl.NumberFormat("en-US");

/** "1 hour", "6 hours". */
function formatHours(hours: number): string {
  return hours === 1 ? "1 hour" : `${hours} hours`;
}

export const FACTS = {
  accountDeletionGraceDays: `${ACCOUNT_DELETION_GRACE_DAYS} days`,
  activityIpRetentionDays: `${ACTIVITY_IP_RETENTION_DAYS} days`,
  alertCheckInterval: `${PLATFORM_ALERT_CHECK_INTERVAL_MS / MS_PER_SECOND} seconds`,
  alertRepeat: formatHours(PLATFORM_ALERT_REPEAT_MS / MS_PER_HOUR),
  auditCsvMaxRows: numberFormat.format(AUDIT_CSV_MAX_ROWS),
  auditPageMax: numberFormat.format(AUDIT_PAGE_MAX),
  backupCodeCount: String(BACKUP_CODE_COUNT),
  billedHourMinutes: `${MIN_BILLED_RUNNING_MINUTES_PER_VM} minutes`,
  capacityAlert: formatPercent(CAPACITY_ALERT_RATIO),
  capacityRefuse: formatPercent(CAPACITY_REFUSE_RATIO),
  legalVersion: LEGAL_VERSION,
  minSellableMargin: formatPercent(MIN_SELLABLE_MARGIN),
  passwordMaxLength: `${PASSWORD_MAX_LENGTH} characters`,
  passwordMinLength: `${PASSWORD_MIN_LENGTH} characters`,
  passwordResetTtl: formatHours(
    PASSWORD_RESET_TOKEN_TTL_SECONDS / SECONDS_PER_HOUR,
  ),
  slackSectionMax: `${numberFormat.format(SLACK_SECTION_MAX_CHARS)} characters`,
  staticIpHourly: formatHourlyCents(STATIC_IP_ADDON.priceHourlyCents),
  staticIpMonthly: formatCents(STATIC_IP_ADDON.priceMonthlyCents),
  staticIpName: STATIC_IP_ADDON.name,
  statusCacheSeconds: `${PLATFORM_STATUS_CACHE_SECONDS} seconds`,
  statusHistoryDays: `${STATUS_HISTORY_DAYS} days`,
  trialDeletionWarningDays: `${TRIAL.deletionWarningDays} days`,
  trialFreeHours: `${TRIAL.freeHours} hours`,
  trialIdleMinutes: `${TRIAL.idleMinutes} minutes`,
  trialInactiveDeleteDays: `${TRIAL.inactiveDeleteDays} days`,
  trialPlan: getPlan(TRIAL.planId)?.name ?? TRIAL.planId,
  trustedDeviceDays: `${TRUSTED_DEVICE_DAYS} days`,
  usageMinimumMonthly: formatCents(USAGE_MINIMUM_MONTHLY_CENTS),
  wakeBuckets: WAKE_TO_READY_BUCKETS_SECONDS.join(", "),
  wakeSources: WAKE_SOURCES.join(", "),
} as const;

export type FactName = keyof typeof FACTS;

export function isFactName(name: string): name is FactName {
  return Object.hasOwn(FACTS, name);
}

export interface BackupRow {
  name: string;
  retention: string;
  slots: string;
}

/** Offsite backup slots and retention per plan (v4 F2). */
export function backupRows(): BackupRow[] {
  return PLAN_LIST.map((plan) => ({
    name: plan.sellable ? plan.name : `${plan.name} (existing servers)`,
    retention: `${plan.backupRetentionDays} days`,
    slots: String(plan.backupSlots),
  }));
}
