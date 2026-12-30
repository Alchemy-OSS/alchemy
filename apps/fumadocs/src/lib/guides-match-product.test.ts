/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  UNPAID_GRACE_DAYS,
  UNPAID_WARNING_DAYS,
} from "@alchemy/shared/billing-grace";
import { MAX_CRASH_RESTARTS } from "@alchemy/shared/crash-loop";
import { NOTIFICATION_EVENTS } from "@alchemy/shared/notifications";

/*
 * Guides that said something the product does not do any more. They are
 * compared with the code, not with another guide.
 */

const REPO = join(import.meta.dir, "..", "..", "..", "..");
const PANEL = "apps/web/src/components/panel";
const WHITE_SPACE = /\s+/g;
const MCP_SETTING = /ALCHEMY_[A-Z_]*[A-Z]/g;
const HAS_A_TOOL = /delete a server|backup|member|invite/;
const OLD_PROMISE = /cannot delete|cannot restore/;

/** A file of the repository, with every run of white space as one space. */
function read(path: string): string {
  return readFileSync(join(REPO, path), "utf8").replaceAll(WHITE_SPACE, " ");
}

function guide(name: string): string {
  return read(`apps/fumadocs/content/docs/${name}.mdx`);
}

/** The text from one piece of text to the next; an error without them. */
function between(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from + start.length);
  if (from === -1 || to === -1) {
    throw new Error(`No text from "${start}" to "${end}"`);
  }
  return text.slice(from, to);
}

describe("the MCP server (#266)", () => {
  const tools = read("packages/mcp/src/generated/tools.ts");
  const mcp = guide("ai-agents/mcp");

  test("the guide names every setting", () => {
    const config = read("packages/mcp/src/config.ts");
    const names = new Set(config.match(MCP_SETTING));
    expect(names.size).toBeGreaterThan(3);
    for (const name of names) {
      expect(mcp).toContain(`| \`${name}\` |`);
      expect(read("apps/fumadocs/content/setup.md")).toContain(
        `- \`${name}\` `,
      );
    }
  });

  test("the guide warns of the tools that cannot be undone", () => {
    for (const tool of [
      "delete_server",
      "delete_files",
      "delete_backup",
      "delete_world",
      "reset_world",
      "restore_backup",
      "invite_member",
      "remove_member",
    ]) {
      expect(tools).toContain(`name: "${tool}"`);
      expect(mcp).toContain(`\`${tool}\``);
    }
  });

  test("no text says that a tool that exists is impossible", () => {
    const never = between(mcp, "## What it can never do", "## Safety");
    expect(never).not.toMatch(HAS_A_TOOL);
    for (const path of [
      "apps/fumadocs/content/setup.md",
      "skills/alchemy-manage-server/SKILL.md",
    ]) {
      expect(read(path)).not.toMatch(OLD_PROMISE);
    }
  });
});

describe("a server that is not paid (#267)", () => {
  const sleep = guide("(platform)/hibernation");

  test("the sleep guide names the deadline and the mails", () => {
    const section = between(
      sleep,
      "## Suspension",
      "## What it means for your bill",
    );
    expect(section).toContain(`Pay within ${UNPAID_GRACE_DAYS} days`);
    expect(section).toContain(
      `After ${UNPAID_GRACE_DAYS} days the server is deleted`,
    );
    expect(UNPAID_WARNING_DAYS).toEqual([0, 7, UNPAID_GRACE_DAYS - 1]);
    expect(section).toContain(
      `after ${UNPAID_WARNING_DAYS[1]} days and on the last day`,
    );
  });

  test("the diagrams show that it wakes up once it is paid", () => {
    for (const text of [sleep, guide("panel/index")]) {
      expect(text).toContain("Suspended --> WakingUp: paid again");
      expect(text).not.toContain("Suspended --> Asleep");
    }
  });
});

describe("names in the panel (#270)", () => {
  /** Guide, the words in it, the file of the panel that shows them. */
  const NAMES: readonly [string, string, string][] = [
    [
      "panel/metrics",
      "Running out of memory",
      `${PANEL}/overview/metrics-insights.tsx`,
    ],
    ["panel/metrics", "Nobody plays", `${PANEL}/overview/metrics-insights.tsx`],
    [
      "panel/metrics",
      "Create schedule",
      `${PANEL}/overview/metrics-insights.tsx`,
    ],
    [
      "panel/startup-variables",
      "Wake when a player joins",
      `${PANEL}/settings/auto-hibernate-card.tsx`,
    ],
    [
      "(platform)/hibernation",
      "Wake when a player joins",
      `${PANEL}/settings/auto-hibernate-card.tsx`,
    ],
    [
      "(platform)/static-ip",
      "Add-ons",
      "apps/web/src/lib/panel/settings-sections.ts",
    ],
    [
      "panel/public-status",
      "Status page",
      "apps/web/src/lib/panel/settings-sections.ts",
    ],
    [
      "panel/public-status",
      'Show "Wake now"',
      `${PANEL}/settings/public-status-card.tsx`,
    ],
    [
      "panel/game-updates",
      "Only when no players are online",
      `${PANEL}/schedules/schedule-editor.tsx`,
    ],
    [
      "panel/backups",
      "What to leave out",
      `${PANEL}/backups/backup-exclude-card.tsx`,
    ],
  ];

  test("the guides use the words the panel shows", () => {
    for (const [name, words, source] of NAMES) {
      expect(guide(name)).toContain(words);
      expect(read(source)).toContain(words);
    }
  });

  test("the guides do not name a control that is not there", () => {
    expect(guide("panel/versions")).not.toContain("Show snapshots");
    expect(guide("panel/sftp")).not.toContain("Account → SFTP password");
    expect(guide("panel/game-updates")).not.toContain("Only when empty");
    expect(guide("panel/startup-variables")).not.toContain(
      "**Auto-wake on connect**",
    );
  });
});

describe("crashes, events and members (#272)", () => {
  test("troubleshooting has the crash limit of the agent", () => {
    expect(guide("(help)/troubleshooting/index")).toContain(
      `up to ${MAX_CRASH_RESTARTS} times. At the **${MAX_CRASH_RESTARTS + 1}th crash`,
    );
  });

  test("both notification pages name every event", () => {
    for (const event of NOTIFICATION_EVENTS) {
      expect(guide("panel/notifications")).toContain(`| \`${event}\` |`);
      expect(guide("api/notifications")).toContain(`"${event}"`);
    }
  });

  test("the API overview gives /members to the members permission", () => {
    expect(guide("api/index")).toContain("| `members` | `/members/*`");
  });
});
