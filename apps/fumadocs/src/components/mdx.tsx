import { Accordion, Accordions } from "fumadocs-ui/components/accordion";
import { Callout } from "fumadocs-ui/components/callout";
import { Card, Cards } from "fumadocs-ui/components/card";
import { Step, Steps } from "fumadocs-ui/components/steps";
import { Tab, Tabs } from "fumadocs-ui/components/tabs";
import defaultMdxComponents from "fumadocs-ui/mdx";
import type { MDXComponents } from "mdx/types";
import { AnatomyFigure } from "@/components/anatomy-figure";
import {
  BackupSlotsTable,
  Fact,
  GameFacts,
  GamePorts,
  GameVariables,
  LocationList,
  PlanTable,
  RegionPriceTable,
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
    GameFacts,
    GamePorts,
    GameVariables,
    LocationList,
    LogDrainTable,
    Mermaid,
    MetricsTable,
    PlanTable,
    PlatformAlertsTable,
    RegionPriceTable,
    ScheduleTemplatesTable,
    Screen,
    Sketch,
    Step,
    StatusComponentsTable,
    Steps,
    Tab,
    Tabs,
    ...components,
  } satisfies MDXComponents;
}

export const useMDXComponents = getMDXComponents;

declare global {
  type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
