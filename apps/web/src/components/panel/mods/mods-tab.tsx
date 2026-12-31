"use client";

import type {
	InstalledMod,
	InstallModResponse,
	ModSearchHit,
	ModVersion,
	RequiredProject,
} from "@alchemy/shared/mods";
import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import { Button } from "@alchemy/ui/components/button";
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from "@alchemy/ui/components/empty";
import { useQuery } from "@tanstack/react-query";
import {
	ExternalLink,
	Loader2,
	Puzzle,
	RotateCw,
	TriangleAlert,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useCallback, useState } from "react";

import { SkeletonOf } from "@/components/skullet";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import {
	effectiveVariable,
	groupVariables,
	hitSource,
	uploadedJarOf,
	workshopDescription,
	workshopLink,
} from "@/lib/panel/mods";
import { panelKeys } from "@/lib/panel/queries";
import { supportsSourceMods } from "@/lib/panel/source-mods";
import { useAgentView } from "../agent-gate";
import { agentAvailable, usePanel } from "../panel-context";
import { VariablesCard } from "../settings/variables-card";
import { PermissionGate } from "../state-screens";
import { usePanelActions } from "../use-panel-actions";
import { DatapacksSection } from "./datapacks/datapacks-section";
import { InstalledMods } from "./installed-mods";
import { MissingDependencies } from "./missing-dependencies";
import { ModSearch } from "./mod-search";
import { ModpacksSection } from "./modpacks-section";
import { SAMPLE_INSTALLED_MODS } from "./skeleton-samples";
import { SourceModsSection } from "./source-mods-section";
import { useModActions } from "./use-mod-actions";

function RestartBanner({ onDismiss }: { onDismiss: () => void }) {
	const { server, can } = usePanel();
	const { power, powerPending } = usePanelActions(server);
	const restart = useCallback(() => {
		power.mutate("restart", { onSuccess: onDismiss });
	}, [onDismiss, power]);
	const running = server.powerState === "running";
	return (
		<Alert>
			<RotateCw />
			<AlertTitle>Restart required</AlertTitle>
			<AlertDescription className="flex flex-wrap items-center gap-2">
				New jars load the next time the server starts.
				{can("power") && running ? (
					<Button
						disabled={powerPending}
						onClick={restart}
						size="xs"
						variant="outline"
					>
						{powerPending ? <Loader2 className="animate-spin" /> : null}
						Restart now
					</Button>
				) : null}
				<Button onClick={onDismiss} size="xs" variant="ghost">
					Dismiss
				</Button>
			</AlertDescription>
		</Alert>
	);
}

function ModrinthSection() {
	const { server, basePath } = usePanel();
	const [restartNeeded, setRestartNeeded] = useState(false);
	const [installingProjectId, setInstallingProjectId] = useState<string | null>(
		null
	);
	const [needed, setNeeded] = useState<RequiredProject[]>([]);
	const { view } = useAgentView();
	const query = useQuery({
		enabled: agentAvailable(server),
		queryFn: () => api.mods.list(server.id),
		queryKey: panelKeys.mods(server.id),
	});
	const onInstalled = useCallback((result: InstallModResponse) => {
		if (result.restartRequired) {
			setRestartNeeded(true);
		}
		const { dependencies } = result;
		if (dependencies?.length) {
			setNeeded((prev) => [...prev, ...dependencies]);
		}
	}, []);
	const { install, remove, update } = useModActions(onInstalled);
	const dismiss = useCallback(() => setRestartNeeded(false), []);
	const dismissNeeded = useCallback(() => setNeeded([]), []);
	const installed = query.data?.mods;
	const onInstall = useCallback(
		(hit: ModSearchHit, version?: ModVersion) => {
			setInstallingProjectId(hit.projectId);
			install.mutate(
				{
					projectId: hit.projectId,
					replaces: uploadedJarOf(installed ?? [], hit),
					source: hitSource(hit),
					title: hit.title,
					versionId: version?.id,
				},
				{ onSettled: () => setInstallingProjectId(null) }
			);
		},
		[install, installed]
	);
	const onInstallNeeded = useCallback(
		({ projectId, title }: RequiredProject) => {
			setInstallingProjectId(projectId);
			install.mutate(
				{ projectId, title },
				{ onSettled: () => setInstallingProjectId(null) }
			);
		},
		[install]
	);
	const onRemove = useCallback(
		(mod: InstalledMod) => remove.mutate(mod),
		[remove]
	);
	const onUpdate = useCallback(
		(mod: InstalledMod, version: ModVersion) =>
			update.mutate({ mod, versionId: version.id }),
		[update]
	);

	if (view === "closed") {
		return (
			<Alert>
				<Puzzle />
				<AlertTitle>Server offline</AlertTitle>
				<AlertDescription>
					Installing and listing plugins needs the server to be awake. Wake or
					start it to manage them.
				</AlertDescription>
			</Alert>
		);
	}
	if (query.isError) {
		return (
			<Alert variant="destructive">
				<TriangleAlert />
				<AlertTitle>Couldn't load mods</AlertTitle>
				<AlertDescription>{errorMessage(query.error)}</AlertDescription>
			</Alert>
		);
	}
	return (
		<SkeletonOf
			data={query.data}
			id="panel-mods-installed"
			label="Loading mods"
			sample={SAMPLE_INSTALLED_MODS}
		>
			{({ target, mods, reason }, isSample) =>
				target ? (
					<div className="grid grid-cols-1 gap-12">
						{restartNeeded ? <RestartBanner onDismiss={dismiss} /> : null}
						<MissingDependencies
							installed={mods}
							installingProjectId={installingProjectId}
							needed={needed}
							onDismiss={dismissNeeded}
							onInstall={onInstallNeeded}
						/>
						<InstalledMods
							busy={remove.isPending || update.isPending}
							mods={mods}
							onRemove={onRemove}
							onUpdate={onUpdate}
							removing={remove.isPending}
							target={target}
						/>
						{/* The search runs its own query: never from a sample. */}
						{isSample ? null : (
							<ModSearch
								installed={mods}
								installingProjectId={installingProjectId}
								onInstall={onInstall}
								target={target}
							/>
						)}
					</div>
				) : (
					<Alert>
						<Puzzle />
						<AlertTitle>This server type can't load plugins or mods</AlertTitle>
						<AlertDescription>
							{reason ??
								"Switch Server type to Paper (plugins) or Fabric (mods) in Settings."}{" "}
							<Link
								className="underline underline-offset-2"
								href={`${basePath}/settings` as Route}
							>
								Open settings
							</Link>
						</AlertDescription>
					</Alert>
				)
			}
		</SkeletonOf>
	);
}

function ModpackCard() {
	const { game, server } = usePanel();
	const variables = groupVariables(game, "modpack");
	if (variables.length === 0) {
		return null;
	}
	const type = effectiveVariable(game, server.variables, "TYPE")?.toUpperCase();
	const active =
		type === "MODRINTH" || type === "AUTO_CURSEFORGE" || type === "FTBA";
	return (
		<VariablesCard
			description={
				<>
					Advanced: set the pack variables by hand. Most packs are easier to
					install from Modpacks above, which also takes a backup first.
				</>
			}
			title="Modpack variables"
			variables={variables}
			variant="plain"
		>
			<p className="flex items-start gap-1.5 text-muted-foreground text-xs">
				<TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" />
				{active
					? "This server runs a modpack. Changing the pack or switching the server type rebuilds the server files; back up your world first."
					: "Switching the server type to a modpack type rebuilds the server files; back up your world first."}
			</p>
		</VariablesCard>
	);
}

function WorkshopCard() {
	const { game } = usePanel();
	const variables = groupVariables(game, "workshop");
	if (variables.length === 0) {
		return null;
	}
	const link = workshopLink(game);
	return (
		<VariablesCard
			description={workshopDescription(game)}
			title="Steam Workshop"
			variables={variables}
			variant="plain"
		>
			{link ? (
				<a
					className="inline-flex items-center gap-1 text-muted-foreground text-xs underline-offset-2 hover:text-foreground hover:underline"
					href={link}
					rel="noopener noreferrer"
					target="_blank"
				>
					Browse the {game.shortName} Workshop{" "}
					<ExternalLink className="size-3" />
				</a>
			) : null}
		</VariablesCard>
	);
}

function ModsContent() {
	const { game } = usePanel();
	if (game.family === "minecraft-java") {
		return (
			<div className="grid grid-cols-1 gap-12">
				<ModrinthSection />
				<DatapacksSection />
				<ModpacksSection />
				<ModpackCard />
			</div>
		);
	}
	if (supportsSourceMods(game)) {
		// WorkshopCard renders nothing for a game without Workshop variables.
		return (
			<div className="grid grid-cols-1 gap-4">
				<SourceModsSection />
				<WorkshopCard />
			</div>
		);
	}
	if (groupVariables(game, "workshop").length > 0) {
		return <WorkshopCard />;
	}
	return (
		<Empty className="py-16">
			<EmptyHeader>
				<EmptyTitle>No mod support for {game.shortName} yet</EmptyTitle>
				<EmptyDescription>
					Add-ons can still be uploaded through the Files tab.
				</EmptyDescription>
			</EmptyHeader>
		</Empty>
	);
}

/**
 * Mods tab (F4): Modrinth plugins/mods + modpacks for Java; SourceMod or
 * CounterStrikeSharp plus the Workshop for the Source games.
 */
export function ModsTab() {
	return (
		<PermissionGate permission="mods">
			<ModsContent />
		</PermissionGate>
	);
}
