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
  countryCodeFromEmoji,
  countryFlagDataUrl,
} from "@alchemy/shared/flags";
import {
  type GameDefinition,
  type GameVariable,
  gameStopTimeoutSeconds,
  getGame,
} from "@alchemy/shared/games";
import { planServerTypeIn } from "@alchemy/shared/hetzner-offers";
import { LEGAL_VERSION } from "@alchemy/shared/legal";
import { zoneLocation } from "@alchemy/shared/location-prices";
import {
  EU_LOCATIONS,
  isLocationOpen,
  PRICE_ZONE_LIST,
} from "@alchemy/shared/locations";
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
<<<<<<< a627ddc0
=======
  LOCATION_LIST,
>>>>>>> 6a64a865
  type LocationId,
  type LocationInfo,
  MIN_BILLED_RUNNING_MINUTES_PER_VM,
  OPEN_LOCATION_LIST,
  openLocationsOf,
  PLAN_LIST,
  type Plan,
  planSupportsGame,
  SELLABLE_PLAN_LIST,
  STATIC_IP_ADDON,
  USAGE_MINIMUM_MONTHLY_CENTS,
} from "@alchemy/shared/plans";
import { TRIAL } from "@alchemy/shared/trial";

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

/**
 * A plan as sold in Europe: the base prices, vCPU and EU locations. Other
 * locations multiply the prices by Hetzner's ratio there (`planPricesIn`).
 */
export interface PlanRow {
  cpu: string;
  hibernated: string;
  id: string;
  /** The open EU locations that sell the plan. */
  locations: string;
  memory: string;
  monthly: string;
  name: string;
  running: string;
  /** "cpx22 (United States: cpx21)": each price zone's own server type. */
  serverType: string;
  /** "Sold" or "Existing servers only (move to Large for free)". */
  status: string;
  volume: string;
}

<<<<<<< a627ddc0
function locationCodes(locations: readonly LocationId[]): string {
  const open = openLocationsOf(locations);
  return open.length > 0 ? open.join(", ") : "none";
=======
function euLocationCodes(plan: Plan): string {
  const open = EU_LOCATIONS.filter(
    (location: LocationId) =>
      plan.locations.includes(location) && isLocationOpen(location),
  );
  return open.length > 0 ? open.join(", ") : "none";
}

/**
 * The Hetzner server type of a plan in every price zone: "cpx22" when it is
 * the same everywhere, otherwise the Europe type followed by the zones that
 * differ, "cpx22 (United States: cpx21)".
 */
export function planServerTypes(plan: Plan): string {
  const [europe, ...others] = PRICE_ZONE_LIST.map((zone) => ({
    name: zone.name,
    type: planServerTypeIn(plan, zoneLocation(zone)),
  }));
  if (!europe) {
    return plan.hetznerServerType;
  }
  const differing = others
    .filter((zone) => zone.type !== europe.type)
    .map((zone) => `${zone.name}: ${zone.type}`);
  return differing.length > 0
    ? `${europe.type} (${differing.join(", ")})`
    : europe.type;
>>>>>>> 6a64a865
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
    locations: euLocationCodes(plan),
    memory: formatMemoryGb(plan.memoryMb),
    monthly: formatCents(plan.priceMonthlyCents),
    name: plan.name,
    running: formatHourlyCents(plan.priceHourlyCents),
    serverType: planServerTypes(plan),
    status,
    volume: `${plan.volumeGb} GB`,
  };
}

export interface LocationRow {
  city: string;
  code: LocationId;
  country: string;
  /** The country flag as a data: URL (Windows draws emoji flags as letters). */
  flagSrc: string | null;
  zone: string;
}

/** The open regions only (`isLocationOpen`); closed ones are not documented. */
export function locationRows(
  locations: readonly LocationInfo[] = OPEN_LOCATION_LIST,
): LocationRow[] {
  return locations.map((location) => ({
    city: location.city,
    code: location.id,
    country: location.country,
    flagSrc: (() => {
      const code = countryCodeFromEmoji(location.flag);
      return code ? countryFlagDataUrl(code) : null;
    })(),
<<<<<<< a627ddc0
=======
    status: isLocationOpen(location.id)
      ? "Open for new servers"
      : "Not open for new servers",
>>>>>>> 6a64a865
    zone: location.networkZone,
  }));
}

export interface VariableRow {
  defaultValue: string;
  key: string;
  label: string;
  notes: string;
}

/** "Whole number from 1 to 32", "At least 0", "Whole number". */
function numberRange(variable: GameVariable): string {
  if (variable.type !== "number") {
    return "";
  }
  const kind = variable.integer ? "Whole number" : "Number";
  const { max, min } = variable;
  if (min !== undefined && max !== undefined) {
    return `${kind} from ${min} to ${max}`;
  }
  if (min !== undefined) {
    return `${kind}, at least ${min}`;
  }
  if (max !== undefined) {
    return `${kind}, at most ${max}`;
  }
  return variable.integer ? kind : "";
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
    // Coded options read as "3 (Europe)", so the table says what each code means.
    const named = variable.options.map((option) =>
      variable.optionLabels?.[option]
        ? `${option} (${variable.optionLabels[option]})`
        : option,
    );
    notes.push(`One of: ${named.join(", ")}`);
  }
  const range = numberRange(variable);
  if (range) {
    notes.push(range);
  }
  if (variable.minLength !== undefined) {
    notes.push(`At least ${variable.minLength} characters`);
  }
  if (variable.patternMessage) {
    notes.push(variable.patternMessage);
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

/** `quit`, or for a game without console input how the stop works. */
function stopText(game: GameDefinition): string {
  if (game.stopCommand) {
    return game.stopCommand;
  }
  return `none (stop signal, then up to ${gameStopTimeoutSeconds(game)} seconds to save)`;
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
    { label: "Stop command", value: stopText(game) },
    {
      label: "Player count",
      value:
        {
          a2s: "Steam A2S query (used by auto sleep)",
          minecraft: "Server List Ping (used by auto sleep)",
          none: "not reported (no auto sleep)",
        }[game.query] ?? game.query,
    },
    {
      label: "Wake on connect",
      value: game.wakeOnConnect
        ? "yes, with the Static IP add-on"
        : "no, wake it from the panel, the app or the API",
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
