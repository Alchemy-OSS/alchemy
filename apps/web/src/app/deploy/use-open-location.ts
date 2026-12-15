"use client";

import {
	catalogPricesStamp,
	subscribeCatalogPrices,
} from "@alchemy/shared/catalog-prices";
import {
	type Dispatch,
	type SetStateAction,
	useEffect,
	useState,
	useSyncExternalStore,
} from "react";

import { type DeployDraft, reconcileLocation } from "./deploy-state";

/**
 * The open regions come with the catalog, often after the wizard read its
 * link: each time they change, keep the draft's region while it is open and
 * take the link's region (or the default) once that is.
 */
export function useOpenLocation(
	setDraft: Dispatch<SetStateAction<DeployDraft>>,
	location: string | null
): void {
	const [linked] = useState(location);
	const stamp = useSyncExternalStore(
		subscribeCatalogPrices,
		catalogPricesStamp,
		catalogPricesStamp
	);
	useEffect(() => {
		if (stamp > 0) {
			setDraft((draft) => reconcileLocation(draft, linked));
		}
	}, [linked, setDraft, stamp]);
}
