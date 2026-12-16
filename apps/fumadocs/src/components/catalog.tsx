import {
  backupRows,
  FACTS,
  type FactName,
  gameFactRows,
  isFactName,
  type PlanSelection,
  planRow,
  requireGame,
  selectPlans,
  variableRows,
} from "@/lib/catalog";
import { loadLiveCatalog } from "@/lib/live-catalog";
import {
  isPlanAddonFact,
  PLAN_ADDON_FACTS,
  type PlanAddonFactName,
  planAddonRows,
  planAddonZones,
} from "@/lib/plan-addons-docs";
import { locationRows, planPriceTable } from "@/lib/sale-tables";

/**
 * MDX components rendering tables straight from `@alchemy/shared` (v5 M13).
 * Server components: the catalog is read at build time.
 */

/**
 * The plans. By default what a customer can buy today: memory, storage and
 * the monthly price in each region that has an open location, read from the
 * live catalog. `show="all"` is the operator's table (Hetzner type, hourly
 * rates), `show="retired"` the plans no longer sold.
 */
export async function PlanTable({
  show = "sellable",
}: {
  show?: PlanSelection;
}) {
  if (show !== "sellable") {
    return <CatalogPlanTable show={show} />;
  }
  const live = await loadLiveCatalog();
  if (!live?.openLocations) {
    return <CatalogPlanTable show={show} />;
  }
  const { rows, zones } = planPriceTable(live.openLocations, live.priceBook);
  return (
    <table>
      <thead>
        <tr>
          <th>Plan</th>
          <th>Memory</th>
          <th>Storage</th>
          {zones.map((zone) => (
            <th key={zone}>{zone}, a month</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id}>
            <td>
              <strong>{row.name}</strong>
            </td>
            <td>{row.memory}</td>
            <td>{row.storage}</td>
            {row.prices.map((price, index) => (
              <td key={zones[index]}>{price}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Plans from the build's own catalog, cheapest first. */
function CatalogPlanTable({ show }: { show: PlanSelection }) {
  const operator = show === "all";
  return (
    <table>
      <thead>
        <tr>
          <th>Plan</th>
          {operator ? <th>Hetzner type</th> : null}
          {operator ? <th>vCPU</th> : null}
          <th>Memory</th>
          <th>Storage</th>
          <th>{operator ? "Monthly" : "Monthly, from"}</th>
          {operator ? <th>Running / h</th> : null}
          {operator ? <th>Asleep / h</th> : null}
          {operator ? <th>EU locations</th> : null}
          {show === "sellable" ? null : <th>Status</th>}
        </tr>
      </thead>
      <tbody>
        {selectPlans(show)
          .map(planRow)
          .map((row) => (
            <tr key={row.id}>
              <td>
                <strong>{row.name}</strong>
              </td>
              {operator ? (
                <td>
                  <code>{row.serverType}</code>
                </td>
              ) : null}
              {operator ? <td>{row.cpu}</td> : null}
              <td>{row.memory}</td>
              <td>{row.volume}</td>
              <td>{row.monthly}</td>
              {operator ? <td>{row.running}</td> : null}
              {operator ? <td>{row.hibernated}</td> : null}
              {operator ? <td>{row.locations}</td> : null}
              {show === "sellable" ? null : <td>{row.status}</td>}
            </tr>
          ))}
      </tbody>
    </table>
  );
}

/** The locations open for new servers today, read from the live catalog. */
export async function LocationList() {
  const live = await loadLiveCatalog();
  if (!live?.openLocations) {
    return (
      <p>
        The list of open locations could not be loaded just now. The region step
        of the deploy page always shows it.
      </p>
    );
  }
  return (
    <table>
      <thead>
        <tr>
          <th>Location</th>
          <th>Country</th>
          <th>Price region</th>
          <th>Code in the API</th>
        </tr>
      </thead>
      <tbody>
        {locationRows(live.openLocations).map((row) => (
          <tr key={row.code}>
            <td>
              <span className="inline-flex items-center gap-2 whitespace-nowrap">
                {row.flagSrc ? (
                  // biome-ignore lint/performance/noImgElement: a tiny inline SVG data URL
                  <img
                    alt=""
                    aria-hidden
                    className="!m-0 h-3.5 w-[21px] shrink-0"
                    height={14}
                    src={row.flagSrc}
                    width={21}
                  />
                ) : null}
                {row.city}
              </span>
            </td>
            <td>{row.country}</td>
            <td>{row.zone}</td>
            <td>
              <code>{row.code}</code>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Ports a game opens (the shared per-game Firewall uses the same list). */
export function GamePorts({ game }: { game: string }) {
  const definition = requireGame(game);
  return (
    <table>
      <thead>
        <tr>
          <th>Name</th>
          <th>Port</th>
          <th>Protocol</th>
          <th>Public</th>
        </tr>
      </thead>
      <tbody>
        {definition.ports.map((port) => (
          <tr key={`${port.name}-${port.port}-${port.protocol}`}>
            <td>{port.name}</td>
            <td>{port.port}</td>
            <td>{port.protocol.toUpperCase()}</td>
            <td>{port.public ? "yes" : "no (bound to 127.0.0.1 on the VM)"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Startup variables of a game, including modpack and workshop ones. */
export function GameVariables({ game }: { game: string }) {
  const rows = variableRows(requireGame(game));
  return (
    <table>
      <thead>
        <tr>
          <th>Variable</th>
          <th>Label</th>
          <th>Default</th>
          <th>Notes</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key}>
            <td>
              <code>{row.key}</code>
            </td>
            <td>{row.label}</td>
            <td>
              {row.defaultValue.startsWith("(") ? (
                <em>{row.defaultValue}</em>
              ) : (
                <code>{row.defaultValue}</code>
              )}
            </td>
            <td>{row.notes}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Key facts of a game: image, plans, memory, install size, first boot. */
export function GameFacts({ game }: { game: string }) {
  const rows = gameFactRows(requireGame(game));
  return (
    <table>
      <tbody>
        {rows.map((row) => (
          <tr key={row.label}>
            <th scope="row">{row.label}</th>
            <td>{row.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A single catalog value in prose, e.g. `<Fact name="trialFreeHours" />`. */
export function Fact({ name }: { name: FactName | string }) {
  if (!isFactName(name)) {
    throw new Error(`Unknown docs fact: ${name}`);
  }
  return <>{FACTS[name]}</>;
}

/** Offsite backup slots and retention per plan. */
export function BackupSlotsTable() {
  return (
    <table>
      <thead>
        <tr>
          <th>Plan</th>
          <th>Offsite slots</th>
          <th>Kept for</th>
        </tr>
      </thead>
      <tbody>
        {backupRows().map((row) => (
          <tr key={row.name}>
            <td>{row.name}</td>
            <td>{row.slots}</td>
            <td>{row.retention}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A plan add-on value in prose, e.g. `<PlanAddonFact name="extraMemoryMonthly" />`. */
export function PlanAddonFact({ name }: { name: PlanAddonFactName | string }) {
  if (!isPlanAddonFact(name)) {
    throw new Error(`Unknown plan add-on fact: ${name}`);
  }
  return <>{PLAN_ADDON_FACTS[name]}</>;
}

/** Extra server price per plan and price zone, and the extra memory cap. */
export function PlanAddonsTable() {
  const zones = planAddonZones();
  return (
    <table>
      <thead>
        <tr>
          <th>Plan</th>
          {zones.map((zone) => (
            <th key={zone.id}>Extra server, {zone.name} (a month)</th>
          ))}
          <th>Extra memory, up to</th>
        </tr>
      </thead>
      <tbody>
        {planAddonRows().map((row) => (
          <tr key={row.name}>
            <td>
              <strong>{row.name}</strong>
            </td>
            {row.extraServer.map((price, index) => (
              <td key={zones[index]?.id ?? index}>{price}</td>
            ))}
            <td>{row.maxMemory}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
