"use client";

import { Button } from "@alchemy/ui/components/button";
import {
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@alchemy/ui/components/dialog";
import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useRef,
} from "react";

/**
 * The steps that add an authenticator app or a passkey open in a dialog on
 * Account → Security, and stand on the page itself when an admin has to set
 * one up first (#119). These parts are what differs between the two.
 */
const OnPageContext = createContext(false);

/** Around steps that no dialog holds. */
export function StepsOnPage({ children }: { children: ReactNode }) {
	return (
		<OnPageContext.Provider value={true}>{children}</OnPageContext.Provider>
	);
}

/** The dialog moves the focus into a new step; a page has to do it itself. */
function PageStepHeader({
	description,
	title,
}: {
	description: string;
	title: string;
}) {
	const heading = useRef<HTMLHeadingElement>(null);
	useEffect(() => {
		// Unless a field of the step took it already.
		if (document.activeElement === document.body) {
			heading.current?.focus();
		}
	}, []);
	return (
		<div className="grid gap-1">
			<h2 className="font-medium outline-none" ref={heading} tabIndex={-1}>
				{title}
			</h2>
			<p className="text-muted-foreground">{description}</p>
		</div>
	);
}

export function StepHeader(props: { description: string; title: string }) {
	if (useContext(OnPageContext)) {
		return <PageStepHeader {...props} />;
	}
	return (
		<DialogHeader>
			<DialogTitle>{props.title}</DialogTitle>
			<DialogDescription>{props.description}</DialogDescription>
		</DialogHeader>
	);
}

/** Leaves the step: closes the dialog, or goes back on a page. */
export function StepCancel({ onCancel }: { onCancel: () => void }) {
	const onPage = useContext(OnPageContext);
	return (
		<Button onClick={onCancel} type="button" variant="ghost">
			{onPage ? "Back" : "Cancel"}
		</Button>
	);
}
