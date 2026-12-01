"use client";

import type { GameServerDto } from "@alchemy/shared/api";
import {
	Breadcrumb,
	BreadcrumbItem,
	BreadcrumbLink,
	BreadcrumbList,
	BreadcrumbPage,
	BreadcrumbSeparator,
} from "@alchemy/ui/components/breadcrumb";
import { Button } from "@alchemy/ui/components/button";
import { Skeleton } from "@alchemy/ui/components/skeleton";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, SearchX, ServerCrash } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useMemo, useRef } from "react";

import { ApiRequestError, api } from "@/lib/api";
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
import { forgetSignedIn } from "@/lib/signed-in-hint";
import { EulaBanner } from "./eula-banner";
import { GuardedLink, PanelNavigationProvider } from "./navigation-guard";
import { buildPanelValue, PanelContext } from "./panel-context";
import { PanelHeader } from "./panel-header";
import { PanelNav } from "./panel-nav";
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

export function PanelSkeleton() {
	return (
		<div className="space-y-4">
			<div className="space-y-6 pt-2">
				<div className="space-y-2">
					<Skeleton className="h-7 w-48" />
					<Skeleton className="h-4 w-72" />
				</div>
				<div className="grid grid-cols-2 gap-x-8 gap-y-4 sm:grid-cols-4">
					<Skeleton className="h-8" />
					<Skeleton className="h-8" />
					<Skeleton className="h-8" />
					<Skeleton className="h-8" />
				</div>
			</div>
			<Skeleton className="h-11 w-full" />
			<Skeleton className="h-80 w-full" />
		</div>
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
	useEffect(() => {
		if (fatal === 401) {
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
						Back to dashboard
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
				<div className="space-y-4 sm:space-y-6">
					<PanelHeader />
					<ConnectionBanner />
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
				<div className="mx-auto w-full max-w-6xl space-y-4 px-4 py-6 sm:px-6">
					<Breadcrumb className="text-[13px]">
						<BreadcrumbList>
							<BreadcrumbItem>
								<BreadcrumbLink
									render={<GuardedLink href={routes.dashboard} />}
								>
									Dashboard
								</BreadcrumbLink>
							</BreadcrumbItem>
							<BreadcrumbSeparator />
							<BreadcrumbItem>
								<BreadcrumbPage className="max-w-[60vw] truncate">
									{server?.name ?? "Server"}
								</BreadcrumbPage>
							</BreadcrumbItem>
						</BreadcrumbList>
					</Breadcrumb>
					{content}
				</div>
			</PanelNavigationProvider>
		</ServerSocketContext.Provider>
	);
}
