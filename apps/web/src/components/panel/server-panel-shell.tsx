"use client";

import type { GameServerDto } from "@alchemy/shared/api";
import { Button } from "@alchemy/ui/components/button";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, SearchX, ServerCrash } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useMemo, useRef } from "react";

import { SKULLET_BLOCK, SkeletonOf } from "@/components/skullet";
import { api } from "@/lib/api";
import { ApiRequestError } from "@/lib/api-request";
import { useEndEarlyView } from "@/lib/early-view";
import { errorMessage } from "@/lib/errors";
import { panelSocketEnabled } from "@/lib/panel/live-socket";
import {
	readPlanHint,
	serializePlanHint,
	writePlanHint,
} from "@/lib/panel/plan-hint";
import { panelTabSegment, prefetchPanelTab } from "@/lib/panel/prefetch";
import {
	ServerSocketContext,
	useServerSocketConnection,
} from "@/lib/panel/use-server-socket";
import { queryKeys } from "@/lib/query-keys";
import { routes } from "@/lib/routes";
import { TRANSITIONAL_STATUSES } from "@/lib/server-status";
import { isSigningOut, useSignOutEnded } from "@/lib/sign-out";
import { forgetSignedIn } from "@/lib/signed-in-hint";
import { useSessionRecheck } from "@/lib/use-session-likely";
import { EulaBanner } from "./eula-banner";
import { LongTasksBanner } from "./long-tasks-banner";
import { PanelNavigationProvider } from "./navigation-guard";
import { PanelCommands } from "./panel-commands";
import { buildPanelValue, PanelContext } from "./panel-context";
import { PanelHeader } from "./panel-header";
import { PanelNav } from "./panel-nav";
import { SAMPLE_PANEL } from "./skeleton-samples";
import { ConnectionBanner, DiskBanner } from "./state-screens";
import { TrialBanner } from "./trial-banner";

function pollInterval(
	server: GameServerDto | undefined,
	socketConnected: boolean
): number | false {
	if (!server || server.status === "deleted") {
		return false;
	}
	const busy =
		TRANSITIONAL_STATUSES.has(server.status) ||
		server.status === "pending_payment" ||
		server.status === "unreachable";
	if (socketConnected) {
		// Server frames keep us up to date; poll slowly as a safety net during transitions.
		return busy ? 10_000 : false;
	}
	return busy ? 4000 : 30_000;
}

function fatalStatus(error: unknown): number | null {
	if (
		error instanceof ApiRequestError &&
		[401, 403, 404].includes(error.status)
	) {
		return error.status;
	}
	return null;
}

/**
 * The header drawn from a sample server; the tab bar and the tab, whose
 * shape depends on the server, as one block each.
 */
export function PanelSkeleton() {
	return (
		<SkeletonOf
			data={null}
			id="panel-shell"
			label="Loading server"
			sample={SAMPLE_PANEL}
		>
			{(panel) => (
				<PanelContext.Provider value={panel}>
					<div className="space-y-4">
						<PanelHeader />
						<div className="h-11 w-full" {...SKULLET_BLOCK} />
						<div className="h-80 w-full" {...SKULLET_BLOCK} />
					</div>
				</PanelContext.Provider>
			)}
		</SkeletonOf>
	);
}

function FullPageMessage({
	icon,
	title,
	description,
	action,
}: {
	icon: ReactNode;
	title: string;
	description: string;
	action?: ReactNode;
}) {
	return (
		<div className="flex flex-col items-center gap-3 px-6 py-20 text-center">
			<div className="text-muted-foreground">{icon}</div>
			<h1 className="font-semibold text-lg tracking-tight">{title}</h1>
			<p className="max-w-md text-muted-foreground text-sm">{description}</p>
			{action}
		</div>
	);
}

/** Client shell for /servers/[id]: loads the server, owns the live socket, renders header + tabs. */
export function ServerPanelShell({
	id,
	children,
}: {
	id: string;
	children: ReactNode;
}) {
	const router = useRouter();
	const queryClient = useQueryClient();
	const socketConnectedRef = useRef(false);

	const query = useQuery({
		// Coming from the dashboard, its list already holds this server: show
		// the panel at once and refresh the record in the background.
		initialData: () =>
			queryClient
				.getQueryData<{ servers: GameServerDto[] }>(queryKeys.servers)
				?.servers.find((entry) => entry.id === id),
		initialDataUpdatedAt: () =>
			queryClient.getQueryState(queryKeys.servers)?.dataUpdatedAt,
		queryFn: () => api.getServer(id),
		queryKey: queryKeys.server(id),
		refetchInterval: (q) =>
			pollInterval(
				q.state.data as GameServerDto | undefined,
				socketConnectedRef.current
			),
	});
	useEndEarlyView(!query.isPending);
	const server = query.data;
	const fatal = fatalStatus(query.error);
	const socket = useServerSocketConnection(
		id,
		panelSocketEnabled(server, fatal)
	);

	useEffect(() => {
		socketConnectedRef.current = socket.connected;
	}, [socket.connected]);

	// Hard load or deep link: start the open tab's data together with the
	// server record instead of one round trip after it. What this browser
	// remembers of the server says which requests the tab will make.
	useEffect(() => {
		if (queryClient.getQueryData(queryKeys.server(id))) {
			// Seeded from the dashboard: the tab is already rendering.
			return;
		}
		prefetchPanelTab(
			queryClient,
			id,
			panelTabSegment(window.location.pathname, id),
			readPlanHint(id),
			new URLSearchParams(window.location.search)
		);
	}, [id, queryClient]);

	// Remember it for the next reload, rewritten only when it changes.
	const hint = server ? serializePlanHint(server) : null;
	const serverRef = useRef(server);
	useEffect(() => {
		serverRef.current = server;
	}, [server]);
	useEffect(() => {
		if (hint && serverRef.current) {
			writePlanHint(serverRef.current);
		}
	}, [hint]);

	// The panel has no separate sign-in check in front of it: the server
	// request is the check, and a 401 sends the visitor to sign in and back.
	useSignOutEnded();
	useSessionRecheck();
	useEffect(() => {
		if (fatal === 401 && !isSigningOut()) {
			forgetSignedIn();
			router.replace(
				routes.login(`${window.location.pathname}${window.location.search}`)
			);
		}
	}, [fatal, router]);

	const panel = useMemo(
		() => (server ? buildPanelValue(server) : null),
		[server]
	);
	const retry = useCallback(() => query.refetch(), [query]);

	let content: ReactNode;
	if (fatal === 404 || fatal === 403) {
		content = (
			<FullPageMessage
				action={
					<Button
						nativeButton={false}
						render={<Link href={routes.dashboard} />}
						variant="outline"
					>
						Back to your servers
					</Button>
				}
				description="This server doesn't exist or you don't have access to it."
				icon={<SearchX className="size-5" />}
				title="Server not found"
			/>
		);
	} else if (panel) {
		content = (
			<PanelContext.Provider value={panel}>
				<PanelCommands />
				<div className="space-y-4">
					<PanelHeader />
					<ConnectionBanner />
					<LongTasksBanner />
					<TrialBanner />
					<EulaBanner />
					<DiskBanner />
					<PanelNav />
					<div className="min-w-0">{children}</div>
				</div>
			</PanelContext.Provider>
		);
	} else if (query.isError && fatal === null) {
		content = (
			<FullPageMessage
				action={
					<Button onClick={retry} variant="outline">
						<RefreshCw />
						Try again
					</Button>
				}
				description={errorMessage(query.error, "Could not load this server.")}
				icon={<ServerCrash className="size-5" />}
				title="Couldn't load server"
			/>
		);
	} else {
		content = <PanelSkeleton />;
	}

	return (
		<ServerSocketContext.Provider value={socket}>
			<PanelNavigationProvider>
				{/* On phones the page ends above the fade behind the bottom bar, so
				    its last lines are never faded (#152). The console fills the
				    window itself and needs no room. */}
				<div className="mx-auto w-full max-w-6xl px-4 pt-5 pb-6 sm:px-6 max-md:[&:not(:has([data-console-output]))]:pb-24">
					{content}
				</div>
			</PanelNavigationProvider>
		</ServerSocketContext.Provider>
	);
}
