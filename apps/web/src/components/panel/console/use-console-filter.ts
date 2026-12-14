"use client";

import {
	CONSOLE_VIEW_FILTERS,
	type ConsoleViewFilter,
} from "@/lib/panel/console-view";
import { oneOf } from "@/lib/url-param";
import { useUrlParam } from "@/lib/use-url-param";

const readFilter = oneOf<ConsoleViewFilter>(CONSOLE_VIEW_FILTERS, "all");

/**
 * The console toolbar's filter (all lines, errors, chat...), kept in the
 * address (`?view=errors`) so a reload, Back and Forward keep it.
 */
export function useConsoleFilter() {
	return useUrlParam<ConsoleViewFilter>("view", readFilter, "all");
}
