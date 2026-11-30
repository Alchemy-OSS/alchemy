"use client";

import { useEffect } from "react";

import { usePanelNavigation } from "@/components/panel/panel-context";

import { setPanelNavigate } from "./menu-store";

/**
 * Lets the command menu (mounted in the root layout, outside the panel)
 * navigate through the panel's unsaved-changes guard, so a jump from the
 * menu asks before discarding an edited file. Mount it once inside
 * `PanelNavigationProvider` in the server panel shell. Renders nothing.
 */
export function CommandMenuPanelBridge() {
	const { navigate } = usePanelNavigation();
	useEffect(() => {
		setPanelNavigate(navigate);
		return () => setPanelNavigate(null);
	}, [navigate]);
	return null;
}
