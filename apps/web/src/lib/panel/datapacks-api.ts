import type {
	DatapackSearchQuery,
	DatapackSearchResponse,
	InstallDatapackInput,
	InstallDatapackResponse,
	InstalledDatapacksResponse,
} from "@alchemy/shared/datapacks";
import type { ModVersionsResponse } from "@alchemy/shared/mods";

import { queryString, request } from "@/lib/api-request";

/** Datapacks of the active world (parity gap 21) [mods]; 404 on older APIs. */
export const datapacksApi = {
	install: (id: string, input: InstallDatapackInput) =>
		request<InstallDatapackResponse>(
			"POST",
			`/servers/${id}/datapacks/install`,
			input
		),
	list: (id: string) =>
		request<InstalledDatapacksResponse>("GET", `/servers/${id}/datapacks`),
	remove: (id: string, fileName: string) =>
		request<{ ok: true }>("POST", `/servers/${id}/datapacks/remove`, {
			fileName,
		}),
	search: (id: string, query: DatapackSearchQuery) =>
		request<DatapackSearchResponse>(
			"GET",
			`/servers/${id}/datapacks/search${queryString({
				limit: query.limit,
				offset: query.offset,
				query: query.query,
				sort: query.sort,
			})}`
		),
	versions: (id: string, projectId: string) =>
		request<ModVersionsResponse>(
			"GET",
			`/servers/${id}/datapacks/projects/${encodeURIComponent(projectId)}/versions`
		),
};
