"use client";

import {
	REFRESH_PLUGINS_COMMAND,
	type SourceCatalogItem,
	type SourceModsResponse,
	type SourceModTarget,
	type SourcePlugin,
} from "@alchemy/shared/source-mods";
import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@alchemy/ui/components/alert-dialog";
import { Badge } from "@alchemy/ui/components/badge";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { Skeleton } from "@alchemy/ui/components/skeleton";
import { Switch } from "@alchemy/ui/components/switch";
import { useQuery } from "@tanstack/react-query";
import {
	ExternalLink,
	Loader2,
	Package,
	Puzzle,
	RotateCw,
	Trash2,
	TriangleAlert,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useCallback, useState } from "react";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatAgo, formatBytes } from "@/lib/panel/format";
import { panelKeys } from "@/lib/panel/queries";
import {
	CATALOG_KIND_LABELS,
	frameworkAction,
	frameworkActionLabel,
	frameworkDescription,
	packageUpdate,
	packageVersionLabel,
	pluginTitle,
} from "@/lib/panel/source-mods";

import { agentAvailable, usePanel } from "../panel-context";
import { usePanelActions } from "../use-panel-actions";
import { SourceAdminsCard } from "./source-admins-card";
import {
	type SourceModChange,
	useSourceModActions,
} from "./use-source-mod-actions";

type Framework = NonNullable<SourceModsResponse["framework"]>;
type Actions = ReturnType<typeof useSourceModActions>;

/** Shown after a change: it loads on the next start (or on a plugin reload). */
function ChangeNotice({
	actions,
	change,
	onDismiss,
	target,
}: {
	actions: Actions;
	change: SourceModChange;
	onDismiss: () => void;
	target: SourceModTarget;
}) {
	const { server, can } = usePanel();
	const { power } = usePanelActions(server);
	const restart = useCallback(() => {
		power.mutate("restart", { onSuccess: onDismiss });
	}, [onDismiss, power]);
	const reload = useCallback(() => {
		actions.refresh.mutate(undefined, { onSuccess: onDismiss });
	}, [actions.refresh, onDismiss]);
	const running = server.powerState === "running";
	const canReload =
		change.pluginsOnly &&
		running &&
		REFRESH_PLUGINS_COMMAND[target.framework] !== undefined;
	return (
		<Alert>
			<RotateCw />
			<AlertTitle>Restart to load the changes</AlertTitle>
			<AlertDescription className="grid gap-2">
				<span>
					{running
						? "The game picks up the changes the next time it starts."
						: "The game picks up the changes when it starts."}
				</span>
				{change.notes.length > 0 ? (
					<ul className="list-disc pl-4">
						{change.notes.map((note) => (
							<li key={note}>{note}</li>
						))}
					</ul>
				) : null}
				<span className="flex flex-wrap items-center gap-2">
					{can("power") && running ? (
						<Button
							disabled={power.isPending}
							onClick={restart}
							size="xs"
							variant="outline"
						>
							{power.isPending ? <Loader2 className="animate-spin" /> : null}
							Restart now
						</Button>
					) : null}
					{canReload ? (
						<Button
							disabled={actions.refresh.isPending}
							onClick={reload}
							size="xs"
							variant="outline"
						>
							{actions.refresh.isPending ? (
								<Loader2 className="animate-spin" />
							) : null}
							Load plugins without a restart
						</Button>
					) : null}
					<Button onClick={onDismiss} size="xs" variant="ghost">
						Dismiss
					</Button>
				</span>
			</AlertDescription>
		</Alert>
	);
}

function FrameworkCard({
	actions,
	framework,
	target,
}: {
	actions: Actions;
	framework: Framework;
	target: SourceModTarget;
}) {
	const { game } = usePanel();
	const [confirmRemove, setConfirmRemove] = useState(false);
	const install = useCallback(
		() => actions.installFramework.mutate(),
		[actions.installFramework]
	);
	const askRemove = useCallback(() => setConfirmRemove(true), []);
	const remove = useCallback(() => {
		actions.removeFramework.mutate();
		setConfirmRemove(false);
	}, [actions.removeFramework]);
	const installing = actions.installFramework.isPending;
	const busy = installing || actions.removeFramework.isPending;
	const action = frameworkAction(framework);
	const present = framework.packages.some((pkg) => pkg.installed);
	return (
		<Card>
			<CardHeader>
				<CardTitle>{framework.name}</CardTitle>
				<CardDescription>
					{frameworkDescription(target.framework, game.name)}
				</CardDescription>
			</CardHeader>
			<CardContent className="grid gap-4 py-4">
				<ul className="divide-y">
					{framework.packages.map((pkg) => {
						const newer = packageUpdate(pkg);
						return (
							<li
								className="flex flex-wrap items-center gap-2 py-2 text-sm"
								key={pkg.id}
							>
								<span className="font-medium">{pkg.name}</span>
								<Badge variant={pkg.installed ? "outline" : "secondary"}>
									{packageVersionLabel(pkg)}
								</Badge>
								{newer ? (
									<Badge variant="secondary">Version {newer} is out</Badge>
								) : null}
							</li>
						);
					})}
				</ul>
				<div className="flex flex-wrap items-center gap-2">
					<Button
						disabled={busy}
						onClick={install}
						size="sm"
						variant={action === "reinstall" ? "outline" : "default"}
					>
						{installing ? <Loader2 className="animate-spin" /> : null}
						{installing
							? "Installing, this takes about a minute"
							: frameworkActionLabel(framework)}
					</Button>
					{present ? (
						<Button
							disabled={busy}
							onClick={askRemove}
							size="sm"
							variant="ghost"
						>
							<Trash2 /> Remove
						</Button>
					) : null}
				</div>
				<p className="text-muted-foreground text-xs">
					{action === "install"
						? "Downloaded from the projects' own sites onto your server. Your game files are not changed."
						: "An update keeps your settings, your admins and the plugins you added."}{" "}
					Alchemy does not make or check these projects.
				</p>
			</CardContent>
			<AlertDialog onOpenChange={setConfirmRemove} open={confirmRemove}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Remove {framework.name}?</AlertDialogTitle>
						<AlertDialogDescription>
							This deletes {framework.name}, Metamod, every plugin and all of
							their settings and admins from the server. Take a backup first if
							you may want them back.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction onClick={remove} variant="destructive">
							Remove everything
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</Card>
	);
}

function PluginRow({
	actions,
	onRemove,
	plugin,
}: {
	actions: Actions;
	onRemove: (plugin: SourcePlugin) => void;
	plugin: SourcePlugin;
}) {
	const title = pluginTitle(plugin.name);
	const onToggle = useCallback(
		(checked: boolean) => actions.toggle.mutate({ disabled: !checked, plugin }),
		[actions.toggle, plugin]
	);
	const remove = useCallback(() => onRemove(plugin), [onRemove, plugin]);
	const busy = actions.toggle.isPending || actions.removePlugin.isPending;
	return (
		<li className="flex items-center gap-3 py-3">
			<span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
				<Package className="size-4" />
			</span>
			<div className="min-w-0 flex-1">
				<p className="flex flex-wrap items-center gap-2 font-medium text-sm">
					<span className="truncate">{title}</span>
					{plugin.disabled ? <Badge variant="secondary">Off</Badge> : null}
				</p>
				<p className="truncate text-muted-foreground text-xs tabular-nums">
					<span className="font-mono">{plugin.path}</span> ·{" "}
					{formatBytes(plugin.sizeBytes)} · changed{" "}
					{formatAgo(plugin.modifiedAt)}
				</p>
			</div>
			<Switch
				aria-label={plugin.disabled ? `Turn on ${title}` : `Turn off ${title}`}
				checked={!plugin.disabled}
				disabled={busy}
				onCheckedChange={onToggle}
			/>
			<Button
				aria-label={`Remove ${title}`}
				disabled={busy}
				onClick={remove}
				size="icon-sm"
				variant="ghost"
			>
				<Trash2 />
			</Button>
		</li>
	);
}

function PluginsCard({
	actions,
	plugins,
	target,
}: {
	actions: Actions;
	plugins: SourcePlugin[];
	target: SourceModTarget;
}) {
	const { basePath } = usePanel();
	const [confirm, setConfirm] = useState<SourcePlugin | null>(null);
	const onOpenChange = useCallback((open: boolean) => {
		if (!open) {
			setConfirm(null);
		}
	}, []);
	const remove = useCallback(() => {
		if (confirm) {
			actions.removePlugin.mutate(confirm);
		}
		setConfirm(null);
	}, [actions.removePlugin, confirm]);
	const kind =
		target.framework === "sourcemod" ? ".smx files" : "plugin folders";
	return (
		<Card>
			<CardHeader>
				<CardTitle>
					Plugins
					<span className="ml-2 font-normal text-muted-foreground text-sm tabular-nums">
						{plugins.length}
					</span>
				</CardTitle>
				<CardDescription>
					Everything in <code className="font-mono">{target.pluginsDir}/</code>,
					including plugins you added yourself. To add one, upload its {kind}{" "}
					there in{" "}
					<Link
						className="underline underline-offset-2"
						href={`${basePath}/files` as Route}
					>
						Files
					</Link>
					.
				</CardDescription>
			</CardHeader>
			<CardContent className="py-4">
				{plugins.length === 0 ? (
					<p className="py-6 text-center text-muted-foreground text-sm">
						No plugins yet.
					</p>
				) : (
					<ul className="divide-y">
						{plugins.map((plugin) => (
							<PluginRow
								actions={actions}
								key={plugin.path}
								onRemove={setConfirm}
								plugin={plugin}
							/>
						))}
					</ul>
				)}
			</CardContent>
			<AlertDialog onOpenChange={onOpenChange} open={confirm !== null}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>
							Remove {confirm ? pluginTitle(confirm.name) : ""}?
						</AlertDialogTitle>
						<AlertDialogDescription>
							The plugin is deleted from the server. Its settings are kept. To
							only stop it from loading, switch it off instead.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction onClick={remove} variant="destructive">
							Remove
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</Card>
	);
}

function CatalogRow({
	actions,
	item,
}: {
	actions: Actions;
	item: SourceCatalogItem;
}) {
	const install = useCallback(
		() => actions.installCatalog.mutate(item),
		[actions.installCatalog, item]
	);
	const remove = useCallback(
		() => actions.removeCatalog.mutate(item),
		[actions.removeCatalog, item]
	);
	const installing =
		actions.installCatalog.isPending &&
		actions.installCatalog.variables?.id === item.id;
	const busy =
		actions.installCatalog.isPending || actions.removeCatalog.isPending;
	return (
		<li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center">
			<div className="min-w-0 flex-1">
				<p className="flex flex-wrap items-center gap-2 font-medium text-sm">
					<span>{item.name}</span>
					<Badge variant="outline">{CATALOG_KIND_LABELS[item.kind]}</Badge>
					{item.installedVersion ? (
						<Badge variant="secondary">Installed {item.installedVersion}</Badge>
					) : null}
				</p>
				<p className="text-muted-foreground text-sm">{item.description}</p>
				<p className="text-muted-foreground text-xs">
					<a
						className="inline-flex items-center gap-1 underline-offset-2 hover:text-foreground hover:underline"
						href={item.homepage}
						rel="noopener noreferrer"
						target="_blank"
					>
						Project page <ExternalLink className="size-3" />
					</a>
					{item.licence ? ` · ${item.licence}` : ""}
				</p>
			</div>
			<div className="flex shrink-0 items-center gap-1">
				<Button disabled={busy} onClick={install} size="sm" variant="outline">
					{installing ? <Loader2 className="animate-spin" /> : null}
					{item.installedVersion ? "Update" : "Install"}
				</Button>
				{item.installedVersion ? (
					<Button
						aria-label={`Remove ${item.name}`}
						disabled={busy}
						onClick={remove}
						size="icon-sm"
						variant="ghost"
					>
						<Trash2 />
					</Button>
				) : null}
			</div>
		</li>
	);
}

function CatalogCard({
	actions,
	catalog,
}: {
	actions: Actions;
	catalog: SourceCatalogItem[];
}) {
	if (catalog.length === 0) {
		return null;
	}
	return (
		<Card>
			<CardHeader>
				<CardTitle>One-click installs</CardTitle>
				<CardDescription>
					The newest release of each project, straight from its authors on
					GitHub. Alchemy does not make or check them. An update keeps the
					settings you changed.
				</CardDescription>
			</CardHeader>
			<CardContent className="py-4">
				<ul className="divide-y">
					{catalog.map((item) => (
						<CatalogRow actions={actions} item={item} key={item.id} />
					))}
				</ul>
			</CardContent>
		</Card>
	);
}

/** SourceMod (TF2, Left 4 Dead 2) or CounterStrikeSharp (CS2) in the Mods tab. */
export function SourceModsSection() {
	const { server } = usePanel();
	const [change, setChange] = useState<SourceModChange | null>(null);
	const query = useQuery({
		enabled: agentAvailable(server),
		queryFn: () => api.sourceMods.list(server.id),
		queryKey: panelKeys.sourceMods(server.id),
	});
	const dismiss = useCallback(() => setChange(null), []);
	const actions = useSourceModActions(
		query.data?.framework?.name ?? "the plugin framework",
		setChange
	);

	if (!agentAvailable(server)) {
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
	if (query.isPending) {
		return <Skeleton className="h-64 w-full rounded-md" />;
	}
	if (query.isError) {
		return (
			<Alert variant="destructive">
				<TriangleAlert />
				<AlertTitle>Couldn't load the plugins</AlertTitle>
				<AlertDescription>{errorMessage(query.error)}</AlertDescription>
			</Alert>
		);
	}
	const { catalog, framework, plugins, reason, target } = query.data;
	if (!(target && framework)) {
		return (
			<Alert>
				<Puzzle />
				<AlertTitle>No plugin framework for this game</AlertTitle>
				<AlertDescription>{reason}</AlertDescription>
			</Alert>
		);
	}
	return (
		<div className="grid gap-4">
			{change ? (
				<ChangeNotice
					actions={actions}
					change={change}
					onDismiss={dismiss}
					target={target}
				/>
			) : null}
			<FrameworkCard actions={actions} framework={framework} target={target} />
			{framework.installed ? (
				<>
					<PluginsCard actions={actions} plugins={plugins} target={target} />
					<CatalogCard actions={actions} catalog={catalog} />
					<SourceAdminsCard target={target} />
				</>
			) : null}
		</div>
	);
}
