"use client";

import type {
	InstallSourceFrameworkResponse,
	SourceCatalogItem,
	SourcePlugin,
} from "@alchemy/shared/source-mods";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { panelKeys } from "@/lib/panel/queries";
import { installedMessage } from "@/lib/panel/source-catalog";
import { pluginTitle } from "@/lib/panel/source-mods";

import { usePanel } from "../panel-context";

export interface SourceModChange {
	/** Things the install wants the customer to know. */
	notes: string[];
	/** True when only plugins changed, so a running SourceMod can load them. */
	pluginsOnly: boolean;
}

/**
 * Mutations of the Mods tab for the Source games. `onChanged` fires after
 * every change that needs a restart (or a plugin reload) to show in game.
 */
export function useSourceModActions(
	frameworkName: string,
	onChanged: (change: SourceModChange) => void
) {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const refetch = () =>
		queryClient.invalidateQueries({
			queryKey: panelKeys.sourceMods(server.id),
		});

	const installFramework = useMutation({
		mutationFn: () => api.sourceMods.installFramework(server.id),
		onError: (error) =>
			toast.error(`Could not install ${frameworkName}: ${errorMessage(error)}`),
		onSuccess: (result: InstallSourceFrameworkResponse) => {
			refetch();
			toast.success(
				`Installed ${result.packages
					.map((pkg) => `${pkg.name} ${pkg.version}`)
					.join(" and ")}`
			);
			onChanged({ notes: result.notes, pluginsOnly: false });
		},
	});

	const removeFramework = useMutation({
		mutationFn: () => api.sourceMods.removeFramework(server.id),
		onError: (error) =>
			toast.error(`Could not remove ${frameworkName}: ${errorMessage(error)}`),
		onSuccess: () => {
			refetch();
			queryClient.removeQueries({
				queryKey: panelKeys.sourceAdmins(server.id),
			});
			toast.success(`Removed ${frameworkName}`);
			onChanged({ notes: [], pluginsOnly: false });
		},
	});

	const installCatalog = useMutation({
		mutationFn: (item: SourceCatalogItem) =>
			api.sourceMods.installCatalog(server.id, item.id),
		onError: (error, item) =>
			toast.error(`Could not install ${item.name}: ${errorMessage(error)}`),
		onSuccess: (result) => {
			refetch();
			toast.success(installedMessage(result));
			const notes: string[] = [];
			if (result.kept.length > 0) {
				notes.push(
					`Your settings were kept (${result.kept.length} config ${result.kept.length === 1 ? "file" : "files"}).`
				);
			}
			for (const part of result.skipped) {
				notes.push(
					`The ${part} folder was left out, because this server's data does not include it.`
				);
			}
			onChanged({ notes, pluginsOnly: true });
		},
	});

	const removeCatalog = useMutation({
		mutationFn: (item: SourceCatalogItem) =>
			api.sourceMods.removeCatalog(server.id, item.id),
		onError: (error, item) =>
			toast.error(`Could not remove ${item.name}: ${errorMessage(error)}`),
		onSuccess: (_data, item) => {
			refetch();
			toast.success(`Removed ${item.name}`);
			onChanged({ notes: [], pluginsOnly: true });
		},
	});

	const toggle = useMutation({
		mutationFn: ({
			plugin,
			disabled,
		}: {
			disabled: boolean;
			plugin: SourcePlugin;
		}) => api.sourceMods.togglePlugin(server.id, plugin.name, disabled),
		onError: (error, { plugin }) =>
			toast.error(
				`Could not change ${pluginTitle(plugin.name)}: ${errorMessage(error)}`
			),
		onSuccess: (_data, { plugin, disabled }) => {
			refetch();
			toast.success(
				`${pluginTitle(plugin.name)} is ${disabled ? "off" : "on"}`
			);
			onChanged({ notes: [], pluginsOnly: true });
		},
	});

	const removePlugin = useMutation({
		mutationFn: (plugin: SourcePlugin) =>
			api.sourceMods.removePlugin(server.id, plugin.name),
		onError: (error, plugin) =>
			toast.error(
				`Could not remove ${pluginTitle(plugin.name)}: ${errorMessage(error)}`
			),
		onSuccess: (_data, plugin) => {
			refetch();
			toast.success(`Removed ${pluginTitle(plugin.name)}`);
			onChanged({ notes: [], pluginsOnly: true });
		},
	});

	const refresh = useMutation({
		mutationFn: () => api.sourceMods.refresh(server.id),
		onError: (error) =>
			toast.error(`Could not load the plugins: ${errorMessage(error)}`),
		onSuccess: (result) => {
			if (result.refreshed) {
				toast.success("Told the server to load the plugin changes");
			} else {
				toast.error("The server is not running, so there is nothing to load");
			}
		},
	});

	return {
		installCatalog,
		installFramework,
		refresh,
		removeCatalog,
		removeFramework,
		removePlugin,
		toggle,
	};
}
