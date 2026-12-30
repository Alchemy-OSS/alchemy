"use client";

import {
	catalogPricesStamp,
	subscribeCatalogPrices,
} from "@alchemy/shared/catalog-prices";
import {
	type Dispatch,
	type SetStateAction,
	useEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";

import {
	type DeployDraft,
	type DeployStep,
	initialDeployState,
	reconcileLocation,
} from "./deploy-state";

/**
 * The open regions come with the catalog, often after the wizard read its
 * link: each time they change, keep the draft's region while it is open and
 * take the link's region (or the default) once that is. The first time, also
 * open the step the link names when only the region was missing for it.
 */
export function useOpenLocation(
	params: Pick<URLSearchParams, "get">,
	initialStep: DeployStep,
	setDraft: Dispatch<SetStateAction<DeployDraft>>,
	setStep: Dispatch<SetStateAction<DeployStep>>
): void {
	// The link as it was opened: the wizard rewrites the address as it goes.
	const [linked] = useState(params);
	const stepRestored = useRef<boolean>(false);
	const stamp = useSyncExternalStore(
		subscribeCatalogPrices,
		catalogPricesStamp,
		catalogPricesStamp
	);
	useEffect(() => {
		if (stamp === 0) {
			return;
		}
		setDraft((draft) => reconcileLocation(draft, linked.get("location")));
		if (!stepRestored.current) {
			stepRestored.current = true;
			const target = initialDeployState(linked).step;
			// Someone who already moved on stays where they are.
			setStep((step) =>
				step === initialStep && target > step ? target : step
			);
		}
	}, [initialStep, linked, setDraft, setStep, stamp]);
}
