import type {
	UnresponsiveSettingsDto,
	UnresponsiveSettingsInput,
} from "@alchemy/shared/unresponsive";

import { request } from "@/lib/api-request";

/** Hung server detection: what happens when the server stops answering [settings]; 404 on older APIs. */
export const unresponsiveApi = {
	get: (id: string) =>
		request<UnresponsiveSettingsDto>("GET", `/servers/${id}/unresponsive`),
	set: (id: string, input: UnresponsiveSettingsInput) =>
		request<UnresponsiveSettingsDto>(
			"PUT",
			`/servers/${id}/unresponsive`,
			input
		),
};
