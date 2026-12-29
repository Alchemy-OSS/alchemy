"use client";

import type { GameServerDto } from "@alchemy/shared/api";
import {
	Command,
	CommandDialog,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
} from "@alchemy/ui/components/command";
import { cn } from "@alchemy/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import {
	BookOpen,
	HardDriveUpload,
	Keyboard,
	KeyRound,
	LayoutDashboard,
	LifeBuoy,
	Plus,
	Search,
	ShieldCheck,
	SlidersHorizontal,
	SunMoon,
	Webhook,
} from "lucide-react";
import type { Route } from "next";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import {
	useCallback,
	useEffect,
	useMemo,
	useState,
	useSyncExternalStore,
} from "react";

import { api } from "@/lib/api";
import {
	isPaletteShortcut,
	type PaletteCommand,
	type PaletteGroup,
	paletteStore,
	serverIdFromPath,
} from "@/lib/command-palette";
import { switchServerHref } from "@/lib/panel/sections";
import { queryKeys } from "@/lib/query-keys";
import { routes } from "@/lib/routes";
import { getStatusView } from "@/lib/server-status";
import { shortcutStore } from "@/lib/shortcuts";
import { DOCS_URL } from "@/lib/site";
import { useFeatures } from "@/lib/use-billing";

import { GameIcon } from "./game-icon";
import { Keys, useModifierLabel } from "./keys";

function usePalette() {
	return useSyncExternalStore(
		paletteStore.subscribe,
		paletteStore.getState,
		paletteStore.getState
	);
}

function selectServers(data: { servers: GameServerDto[] }) {
	return data.servers.filter((server) => server.status !== "deleted");
}

function CommandRow({
	command,
	onRun,
	query,
}: {
	command: PaletteCommand;
	onRun: (command: PaletteCommand) => void;
	/** Set for a command made from the query: it must always match it. */
	query?: string;
}) {
	const onSelect = useCallback(() => onRun(command), [command, onRun]);
	return (
		<CommandItem
			className="gap-2.5 rounded-md! px-2.5 py-2 text-sm"
			disabled={command.disabled}
			keywords={command.keywords ? [command.keywords] : undefined}
			onSelect={onSelect}
			value={
				query === undefined
					? `${command.label} ${command.id}`
					: `${query} ${command.id}`
			}
		>
			{command.icon ? (
				<span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground">
					{command.icon}
				</span>
			) : null}
			<span className="truncate">{command.label}</span>
			{command.hint ? (
				<span className="truncate text-[13px] text-muted-foreground">
					{command.hint}
				</span>
			) : null}
			{command.shortcut ? (
				<Keys className="ml-auto" keys={command.shortcut} />
			) : (
				// Keeps the row's own check mark from showing.
				<span className="ml-auto" data-slot="command-shortcut" />
			)}
		</CommandItem>
	);
}

/**
 * The command palette: every section of the open server, its power actions,
 * all your servers and the account pages, one search away. Opens with
 * Ctrl + K (Cmd + K on a Mac) from any signed-in page.
 */
export function CommandPalette() {
	const { open } = usePalette();

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (!isPaletteShortcut(event)) {
				return;
			}
			// Inside the code editor Ctrl + K starts its own key chords.
			const target = event.target as Element | null;
			if (target?.closest?.(".monaco-editor")) {
				return;
			}
			event.preventDefault();
			paletteStore.toggle();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	// Mounted only while open: a closed palette costs nothing on the page.
	return open ? <PaletteDialog /> : null;
}

function PaletteDialog() {
	const { groups, navigate } = usePalette();
	const router = useRouter();
	const pathname = usePathname();
	const features = useFeatures();
	const { resolvedTheme, setTheme } = useTheme();
	const currentId = serverIdFromPath(pathname);
	const [query, setQuery] = useState("");

	const servers = useQuery({
		queryFn: api.listServers,
		queryKey: queryKeys.servers,
		select: selectServers,
		staleTime: 15_000,
	});

	const go = useCallback(
		(href: string) => {
			if (navigate) {
				navigate(href);
			} else {
				router.push(href as Route);
			}
		},
		[navigate, router]
	);

	const builtIn = useMemo<PaletteGroup[]>(() => {
		const serverCommands: PaletteCommand[] = (servers.data ?? [])
			.filter((server) => server.id !== currentId)
			.map((server) => ({
				hint: getStatusView(server.status, server.powerState).label,
				icon: <GameIcon className="size-5" gameId={server.gameId} />,
				id: `server-${server.id}`,
				keywords: `${server.gameId} ${server.connectAddress ?? ""}`,
				label: server.name,
				run: () =>
					go(
						currentId
							? switchServerHref(pathname, currentId, server.id)
							: routes.server(server.id)
					),
			}));
		const account: PaletteCommand[] = [
			{
				icon: <LayoutDashboard />,
				id: "go-servers",
				keywords: "dashboard home list",
				label: "All servers",
				run: () => go(routes.dashboard),
			},
			{
				icon: <Plus />,
				id: "go-deploy",
				keywords: "create deploy add",
				label: "New server",
				run: () => go(routes.deploy()),
			},
			{
				icon: <ShieldCheck />,
				id: "go-security",
				keywords: "password two-factor 2fa sessions account",
				label: "Account security",
				run: () => go(routes.accountSecurity),
			},
			{
				icon: <KeyRound />,
				id: "go-api-keys",
				keywords: "token api sdk cli",
				label: "API keys",
				run: () => go(routes.accountApiKeys),
			},
			{
				icon: <Webhook />,
				id: "go-webhook",
				keywords: "events notifications billing integration account",
				label: "Account webhook",
				run: () => go(routes.accountWebhook),
			},
			{
				icon: <SlidersHorizontal />,
				id: "go-preferences",
				keywords: "time zone timezone clock account",
				label: "Preferences",
				run: () => go(routes.accountPreferences),
			},
		];
		if (features.sftp) {
			account.push({
				icon: <HardDriveUpload />,
				id: "go-sftp",
				keywords: "ftp password upload",
				label: "SFTP password",
				run: () => go(routes.accountSftp),
			});
		}
		account.push({
			icon: <LifeBuoy />,
			id: "go-support",
			keywords: "help contact troubleshooting",
			label: "Support",
			run: () => go(routes.support),
		});
		if (DOCS_URL) {
			const docs = DOCS_URL;
			account.push({
				icon: <BookOpen />,
				id: "go-docs",
				keywords: "documentation guide help",
				label: "Docs",
				run: () => window.location.assign(docs),
			});
		}
		account.push({
			icon: <Keyboard />,
			id: "show-shortcuts",
			keywords: "keys hotkeys help",
			label: "Keyboard shortcuts",
			run: () => shortcutStore.setOpen(true),
			shortcut: ["?"],
		});
		account.push({
			icon: <SunMoon />,
			id: "toggle-theme",
			keywords: "dark light mode appearance",
			label: resolvedTheme === "dark" ? "Use light theme" : "Use dark theme",
			run: () => setTheme(resolvedTheme === "dark" ? "light" : "dark"),
		});
		return [
			{
				commands: serverCommands,
				heading: currentId ? "Switch server" : "Servers",
				id: "servers",
				order: 100,
			},
			{ commands: account, heading: "Go to", id: "account", order: 200 },
		];
	}, [
		currentId,
		features.sftp,
		go,
		pathname,
		resolvedTheme,
		servers.data,
		setTheme,
	]);

	const all = useMemo(
		() =>
			[...groups, ...builtIn]
				.map((group) => ({
					...group,
					typed: group.fromQuery?.(query) ?? [],
				}))
				.filter((group) => group.commands.length + group.typed.length > 0)
				.sort((a, b) => a.order - b.order),
		[builtIn, groups, query]
	);
	const hints = groups
		.map((group) => group.queryHint)
		.filter((hint): hint is string => Boolean(hint));
	const placeholder = ["Search sections, servers and actions", ...hints].join(
		", or "
	);

	const onOpenChange = useCallback(
		(next: boolean) => paletteStore.setOpen(next),
		[]
	);
	const run = useCallback((command: PaletteCommand) => {
		paletteStore.setOpen(false);
		command.run();
	}, []);

	return (
		<CommandDialog
			className="rounded-xl sm:max-w-xl"
			description="Search sections, servers and actions."
			onOpenChange={onOpenChange}
			open
			title="Command palette"
		>
			<Command className="**:data-[slot=input-group]:h-12! **:data-[slot=command-input]:text-sm">
				<CommandInput
					onValueChange={setQuery}
					placeholder={placeholder}
					value={query}
				/>
				<CommandList className="max-h-[min(60vh,26rem)] p-1.5">
					<CommandEmpty className="text-muted-foreground text-sm">
						Nothing matches.
					</CommandEmpty>
					{all.map((group) => (
						<CommandGroup heading={group.heading} key={group.id}>
							{group.typed.map((command) => (
								<CommandRow
									command={command}
									key={command.id}
									onRun={run}
									query={query}
								/>
							))}
							{group.commands.map((command) => (
								<CommandRow command={command} key={command.id} onRun={run} />
							))}
						</CommandGroup>
					))}
				</CommandList>
			</Command>
		</CommandDialog>
	);
}

/** Header button that opens the palette and shows its shortcut. */
export function PaletteTrigger({ className }: { className?: string }) {
	const modifier = useModifierLabel();
	const open = useCallback(() => paletteStore.setOpen(true), []);
	return (
		<button
			aria-keyshortcuts="Control+K Meta+K"
			className={cn(
				"inline-flex size-8 items-center justify-center gap-2 rounded-full bg-input/60 text-[13px] text-muted-foreground outline-none transition-colors hover:bg-input hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:w-auto md:pr-1.5 md:pl-3 dark:bg-input dark:hover:bg-input/80",
				className
			)}
			onClick={open}
			type="button"
		>
			<Search aria-hidden className="size-3.5" />
			<span className="sr-only md:not-sr-only">Jump to</span>
			<Keys className="ml-3 hidden md:inline-flex" keys={[modifier, "K"]} />
		</button>
	);
}
