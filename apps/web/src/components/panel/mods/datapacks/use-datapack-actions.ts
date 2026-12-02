"use client";

import type {
	InstallDatapackInput,
	InstallDatapackResponse,
	InstalledDatapack,
	InstalledDatapacksResponse,
} from "@alchemy/shared/datapacks";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { errorMessage } from "@/lib/errors";
import { datapackKeys, datapackTitle } from "@/lib/panel/datapacks";
import { datapacksApi } from "@/lib/panel/datapacks-api";

import { usePanel } from "../../panel-context";

/** What the toast and the error name: a search hit or an installed pack. */
export type DatapackInstallRequest = InstallDatapackInput & { title: string };

/**
 * Install (also used for updates, with `replaces`) and remove for the
 * datapacks section. `onChanged` fires after either succeeds so the
 * section can show the reload notice.
 */
export function useDatapackActions(onChanged: () => void) {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const key = datapackKeys.list(server.id);

	const install = useMutation({
		mutationFn: ({ title: _title, ...input }: DatapackInstallRequest) =>
			datapacksApi.install(server.id, input),
		onError: (error, input) =>
			toast.error(`Could not install ${input.title}: ${errorMessage(error)}`),
		onSuccess: (result: InstallDatapackResponse, input) => {
			queryClient.invalidateQueries({ exact: true, queryKey: key });
			const version = result.datapack.modrinth?.versionNumber;
			toast.success(
				`${input.replaces ? "Updated" : "Installed"} ${input.title}${version ? ` ${version}` : ""}`
			);
			onChanged();
		},
	});

	const remove = useMutation({
		mutationFn: (pack: InstalledDatapack) =>
			datapacksApi.remove(server.id, pack.fileName),
		onError: (error, pack) =>
			toast.error(
				`Could not remove ${datapackTitle(pack)}: ${errorMessage(error)}`
			),
		onSuccess: (_data, pack) => {
			queryClient.setQueryData<InstalledDatapacksResponse>(key, (prev) =>
				prev
					? {
							...prev,
							datapacks: prev.datapacks.filter((p) => p.path !== pack.path),
						}
					: prev
			);
			toast.success(`Removed ${datapackTitle(pack)}`);
			onChanged();
		},
	});

	return { install, remove };
}
