import { Callout } from "fumadocs-ui/components/callout";
import { Card, Cards } from "fumadocs-ui/components/card";
import { File, Files, Folder } from "fumadocs-ui/components/files";
import { Step, Steps } from "fumadocs-ui/components/steps";
import { Tab, Tabs } from "fumadocs-ui/components/tabs";
import { TypeTable } from "fumadocs-ui/components/type-table";
import defaultMdxComponents from "fumadocs-ui/mdx";
import type { MDXComponents } from "mdx/types";
import { Accordion, Accordions } from "@/components/accordions";
import { AnatomyFigure } from "@/components/anatomy-figure";
import { APIPage } from "@/components/api-page";
import {
  BackupSlotsTable,
  Fact,
  GameFacts,
  GamePorts,
  GameVariables,
  LocationList,
  PlanAddonFact,
  PlanAddonsTable,
  PlanTable,
} from "@/components/catalog";
import { Mermaid, Screen, Sketch } from "@/components/diagrams";
import {
  AuditCsvColumns,
  LogDrainTable,
  MetricsTable,
  PlatformAlertsTable,
  StatusComponentsTable,
} from "@/components/observability";
import { CrashSignaturesTable, ScheduleTemplatesTable } from "@/components/v7";

export function getMDXComponents(components?: MDXComponents) {
  return {
    ...defaultMdxComponents,
    Accordion,
    Accordions,
    AnatomyFigure,
    AuditCsvColumns,
    BackupSlotsTable,
    Callout,
    Card,
    Cards,
    CrashSignaturesTable,
    Fact,
    File,
    Files,
    Folder,
    GameFacts,
    GamePorts,
    GameVariables,
    LocationList,
    LogDrainTable,
    Mermaid,
    MetricsTable,
    // The generated API reference pages (`api/reference`) render through this.
    OpenAPIPage: APIPage,
    PlanAddonFact,
    PlanAddonsTable,
    PlanTable,
    PlatformAlertsTable,
    ScheduleTemplatesTable,
    Screen,
    Sketch,
    Step,
    StatusComponentsTable,
    Steps,
    Tab,
    Tabs,
    TypeTable,
    ...components,
  } satisfies MDXComponents;
}

export const useMDXComponents = getMDXComponents;

declare global {
  type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
