"use client";

import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import { Loader2 } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import {
	type AgentView,
	agentView,
	keepsTab,
	RECONNECT_GRACE_MS,
} from "@/lib/panel/agent-view";

import { agentAvailable, usePanel } from "./panel-context";
import {
	ProvisioningScreen,
	stateScreenFor,
	UnreachableScreen,
} from "./state-screens";

/** What a tab that needs the live connection shows now, and whether to keep it. */
export function useAgentView(): { keep: boolean; view: AgentView } {
	const { server } = usePanel();
	const available = agentAvailable(server);
	const [wasOpen, setWasOpen] = useState(available);
	const [waitedOut, setWaitedOut] = useState(false);
	const open = available || keepsTab(server.status, wasOpen);
	if (open !== wasOpen) {
		setWasOpen(open);
	}
	useEffect(() => {
		if (available) {
			return;
		}
		const timer = setTimeout(() => setWaitedOut(true), RECONNECT_GRACE_MS);
		return () => {
			clearTimeout(timer);
			setWaitedOut(false);
		};
	}, [available]);
	return {
		keep: open,
		view: agentView({
			available,
			status: server.status,
			waitedOut,
			wasOpen: open,
		}),
	};
}

export function ReconnectingNote() {
	return (
		<Alert className="mb-4" role="status">
			<Loader2 className="animate-spin" />
			<AlertTitle>Reconnecting to your server…</AlertTitle>
			<AlertDescription>
				This page stays as it is. Changes can be saved once the connection is
				back, usually within a few seconds.
			</AlertDescription>
		</Alert>
	);
}

/**
 * Wraps tabs that need a live agent (console, files, backups). Renders the
 * matching state screen when the machine is asleep, being set up, etc. A tab
 * that was open stays through a short drop, and is kept behind the screen in
 * a longer one, so unsaved edits are not lost (#298).
 */
export function AgentGate({ children }: { children: ReactNode }) {
	const { server } = usePanel();
	const { keep, view } = useAgentView();
	const screen = stateScreenFor(server);
	if (screen) {
		return screen;
	}
	if (server.status === "installing" && view === "closed") {
		return <ProvisioningScreen />;
	}
	return (
		<>
			{view === "reconnecting" ? <ReconnectingNote /> : null}
			{view === "closed" ? <UnreachableScreen /> : null}
			{keep ? (
				<div className={view === "closed" ? "hidden" : "contents"}>
					{children}
				</div>
			) : null}
		</>
	);
}
