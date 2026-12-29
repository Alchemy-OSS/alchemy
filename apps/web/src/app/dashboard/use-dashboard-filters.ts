import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import {
	type DashboardFilters,
	dashboardQueryString,
	parseDashboardFilters,
	type StatusFilter,
	syncFiltersFromUrl,
} from "@/lib/dashboard";

/** Search and status from the URL, kept in step with it. */
export function useDashboardFilters() {
	const searchParams = useSearchParams();
	const [filters, setFilters] = useState<DashboardFilters>(() =>
		parseDashboardFilters(searchParams)
	);
	// Mirror search + status in the URL without a navigation (shareable, reload safe).
	useEffect(() => {
		const next = `${window.location.pathname}${dashboardQueryString(filters)}`;
		if (`${window.location.pathname}${window.location.search}` !== next) {
			window.history.replaceState(window.history.state, "", next);
		}
	}, [filters]);
	// Adopt the URL's filters after a navigation that keeps this view mounted
	// (header link to bare /dashboard, back/forward). Ignore stale router
	// updates from our own replaceState that the address bar has moved past.
	const urlQuery = searchParams.toString();
	useEffect(() => {
		const current = new URLSearchParams(window.location.search).toString();
		if (current !== urlQuery) {
			return;
		}
		const fromUrl = parseDashboardFilters(new URLSearchParams(urlQuery));
		setFilters((prev) => syncFiltersFromUrl(prev, fromUrl));
	}, [urlQuery]);
	const onQuery = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setFilters((prev) => ({ ...prev, q: event.target.value })),
		[]
	);
	const onStatus = useCallback((status: StatusFilter) => {
		setFilters((prev) => ({ ...prev, status }));
	}, []);
	const clearFilters = useCallback(
		() => setFilters({ q: "", status: "all" }),
		[]
	);
	const showAllStatuses = useCallback(
		() => setFilters((prev) => ({ ...prev, status: "all" })),
		[]
	);
	const onGroupFilter = useCallback(
		(group: string) => setFilters((prev) => ({ ...prev, group })),
		[]
	);
	return {
		clearFilters,
		filters,
		onGroupFilter,
		onQuery,
		onStatus,
		showAllStatuses,
	};
}
