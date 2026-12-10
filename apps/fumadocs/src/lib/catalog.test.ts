/// <reference types="bun" />
import { afterEach, describe, expect, test } from "bun:test";

import { GAME_LIST, GAMES } from "@alchemy/shared/games";
import { ALL_LOCATIONS, EU_LOCATIONS } from "@alchemy/shared/locations";
import { installOpenLocations } from "@alchemy/shared/open-locations";
import {
  openLocationList,
  PLANS,
  SELLABLE_PLAN_LIST,
  STATIC_IP_ADDON,
} from "@alchemy/shared/plans";
import { TRIAL } from "@alchemy/shared/trial";

import {
  FACTS,
  formatHourlyCents,
  formatMemoryGb,
  gameFactRows,
  isFactName,
  locationRows,
  planRow,
  planServerTypes,
  requireGame,
  selectPlans,
  variableRows,
} from "./catalog";

describe("plan tables", () => {
  afterEach(() => {
    installOpenLocations(EU_LOCATIONS);
  });

  test("the default table lists exactly the sellable plans, cheapest first", () => {
    const ids = selectPlans("sellable").map((plan) => plan.id);
    expect(ids).toEqual(SELLABLE_PLAN_LIST.map((plan) => plan.id));
    expect(ids).toEqual(["spark", "ember", "blaze", "colossus"]);
  });

  test("retired plans are only the two dedicated ones, with their free move", () => {
    const rows = selectPlans("retired").map(planRow);
    expect(rows.map((row) => row.id)).toEqual(["inferno", "titan"]);
    expect(rows[0]?.status).toBe("Existing servers only (free move to Large)");
    expect(rows[1]?.status).toBe(
      "Existing servers only (free move to Extra Large)",
    );
  });

  test("rows carry the shared prices", () => {
    const spark = planRow(PLANS.spark);
    expect(spark).toMatchObject({
      cpu: "2 shared",
      hibernated: "0.2¢",
      memory: "4 GB",
      monthly: "$29.99",
      running: "5.5¢",
      serverType: "cpx22",
      status: "Sold",
      volume: "15 GB",
    });
    expect(planRow(PLANS.colossus).monthly).toBe("$199.99");
    expect(planRow(PLANS.titan).cpu).toBe("8 dedicated");
  });

  test("only Europe is open by default, so no other zone is named", () => {
    expect(planServerTypes(PLANS.spark)).toBe("cpx22");
    expect(planServerTypes(PLANS.colossus)).toBe("cpx62");
  });

  test("the server type column shows each open price zone's own type", () => {
    installOpenLocations(ALL_LOCATIONS);
    expect(planServerTypes(PLANS.ember)).toBe("cpx32 (United States: cpx31)");
    expect(planServerTypes(PLANS.blaze)).toBe("cpx42 (United States: cpx41)");
    expect(planServerTypes(PLANS.colossus)).toBe(
      "cpx62 (United States: cpx51)",
    );
    // Same type in every zone: no zone list.
    expect(planServerTypes(PLANS.inferno)).toBe("ccx23");
  });

  test("the plan table lists the EU locations of the Europe prices", () => {
    expect(planRow(PLANS.inferno).locations).toBe("fsn1, nbg1, hel1");
    expect(planRow(PLANS.spark).locations).toBe("fsn1, nbg1, hel1");
  });
});

describe("formatting", () => {
  test("hourly cents keep their fraction", () => {
    expect(formatHourlyCents(1.9)).toBe("1.9¢");
    expect(formatHourlyCents(10)).toBe("10¢");
    expect(formatHourlyCents(0.7)).toBe("0.7¢");
  });

  test("memory in GB", () => {
    expect(formatMemoryGb(4096)).toBe("4 GB");
    expect(formatMemoryGb(1536)).toBe("1.5 GB");
  });
});

describe("locations", () => {
  test("only the open regions (Europe) are listed", () => {
    const rows = locationRows();
    expect(rows.map((row) => row.code).sort()).toEqual([
      "fsn1",
      "hel1",
      "nbg1",
    ]);
    expect(rows.map((row) => row.code)).toEqual(
      openLocationList().map((location) => location.id),
    );
  });
});

describe("games", () => {
  test("every catalog variable gets a row", () => {
    for (const game of GAME_LIST) {
      expect(variableRows(game).map((row) => row.key)).toEqual(
        game.variables.map((variable) => variable.key),
      );
    }
  });

  test("the CS2 GSLT is flagged as required for internet play", () => {
    const token = variableRows(GAMES.cs2).find(
      (row) => row.key === "SRCDS_TOKEN",
    );
    expect(token?.notes).toContain("Required for internet play");
    expect(token?.notes).toContain("LAN-only");
  });

  test("generated secrets never show a default", () => {
    const rcon = variableRows(GAMES.cs2).find(
      (row) => row.key === "CS2_RCONPW",
    );
    expect(rcon?.defaultValue).toBe("(generated)");
  });

  test("Minecraft facts mention the EULA, CS2 facts do not", () => {
    const java = gameFactRows(GAMES["minecraft-java"]).map((row) => row.label);
    expect(java).toContain("License");
    const cs2 = gameFactRows(GAMES.cs2).map((row) => row.label);
    expect(cs2).not.toContain("License");
    expect(cs2).toContain("First boot");
  });

  test("CS2 is sold only on plans with room for its install", () => {
    const plans = gameFactRows(GAMES.cs2).find(
      (row) => row.label === "Plans that run it",
    );
    expect(plans?.value).toBe("Large, Extra Large");
  });

  test("every game has facts, and none carries a beta status", () => {
    for (const game of GAME_LIST) {
      const labels = gameFactRows(game).map((row) => row.label);
      expect(labels).toContain("Wake on connect");
      expect(labels).not.toContain("Status");
    }
  });

  test("the eight newer games are in the catalog the docs render", () => {
    const newer = [
      "gmod",
      "l4d2",
      "rust",
      "valheim",
      "palworld",
      "terraria",
      "satisfactory",
      "project-zomboid",
    ];
    const ids = GAME_LIST.map((game): string => game.id);
    for (const id of newer) {
      expect(ids).toContain(id);
      expect(requireGame(id).id).toBe(id);
    }
  });

  test("a game without a console stop command shows the stop grace", () => {
    const stop = gameFactRows(GAMES.rust).find(
      (row) => row.label === "Stop command",
    );
    expect(stop?.value).toBe(
      "none (stop signal, then up to 120 seconds to save)",
    );
    expect(
      gameFactRows(GAMES.terraria).find((row) => row.label === "Stop command")
        ?.value,
    ).toBe("exit");
  });

  test("wake on connect follows the definition", () => {
    const wake = (id: keyof typeof GAMES) =>
      gameFactRows(GAMES[id]).find((row) => row.label === "Wake on connect")
        ?.value;
    expect(wake("gmod")).toBe("yes, with the Static IP add-on");
    expect(wake("palworld")).toBe(
      "no, wake it from the panel, the app or the API",
    );
  });

  test("Palworld and Satisfactory need the 16 GB plan", () => {
    for (const id of ["palworld", "satisfactory"] as const) {
      const plans = gameFactRows(GAMES[id]).find(
        (row) => row.label === "Plans that run it",
      );
      expect(plans?.value.startsWith("Large, ")).toBe(true);
    }
  });

  test("variable limits are shown in the notes", () => {
    const players = variableRows(GAMES.palworld).find(
      (row) => row.key === "PLAYERS",
    );
    expect(players?.notes).toContain("Whole number from 1 to 32");
    const pass = variableRows(GAMES.valheim).find(
      (row) => row.key === "SERVER_PASS",
    );
    expect(pass?.notes).toContain("At least 5 characters");
    expect(pass?.defaultValue).toBe("(generated)");
    const map = variableRows(GAMES.gmod).find((row) => row.key === "MAP");
    expect(map?.notes).toContain("Use only letters, digits, - and _");
    const rate = variableRows(GAMES.palworld).find(
      (row) => row.key === "EXP_RATE",
    );
    expect(rate?.notes).toContain("Number, at least 0");
  });

  test("unknown games fail the build instead of rendering nothing", () => {
    expect(() => requireGame("quake")).toThrow("Unknown game id");
  });
});

describe("facts", () => {
  test("facts follow the shared constants", () => {
    expect(FACTS.trialFreeHours).toBe(`${TRIAL.freeHours} hours`);
    expect(FACTS.trialInactiveDeleteDays).toBe("7 days");
    expect(FACTS.trialDeletionWarningDays).toBe("2 days");
    expect(FACTS.staticIpMonthly).toBe("$4.99");
    expect(FACTS.staticIpHourly).toBe(`${STATIC_IP_ADDON.priceHourlyCents}¢`);
    expect(FACTS.usageMinimumMonthly).toBe("$3.00");
    expect(FACTS.minSellableMargin).toBe("10%");
  });

  test("fact names are validated", () => {
    expect(isFactName("trialFreeHours")).toBe(true);
    expect(isFactName("toString")).toBe(false);
  });
});
