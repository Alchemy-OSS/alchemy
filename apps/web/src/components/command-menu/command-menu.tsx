"use client";

import type { AccountDto, GameServerDto } from "@alchemy/shared/api";
import {
	Command,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
	CommandShortcut,
} from "@alchemy/ui/components/command";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@alchemy/ui/components/dialog";
import { type QueryKey, useQueryClient } from "@tanstack/react-query";
import {
	Activity,
	Archive,
	BookOpen,
	Bot,
	CalendarClock,
	Copy,
	FileDown,
	Folder,
	Gauge,
	Globe,
	HardDriveUpload,
	KeyRound,
	LayoutDashboard,
	LifeBuoy,
	type LucideIcon,
	Moon,
	Play,
	Puzzle,
	Rocket,
	RotateCw,
	ScrollText,
	Server,
	Settings,
	Shield,
	ShieldCheck,
	Skull,
	Square,
	Sunrise,
	Terminal,
	Users,
	Webhook,
} from "lucide-react";
import type { Route } from "next";
import { usePathname, useRouter } from "next/navigation";
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";

import type { CatalogResponse } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { queryKeys } from "@/lib/query-keys";
import { routes } from "@/lib/routes";
import { DOCS_URL } from "@/lib/site";

import {
	buildEntries,
	buildSections,
	CONFIRM_ACTIONS,
	type CommandEntry,
	type CommandGroupId,
	type CommandIcon,
	isRecentWorthy,
	mergeServers,
	serverIdFromPath,
} from "./commands";
import {
	type ConfirmAction,
	ConfirmActionDialog,
	type PendingConfirm,
} from "./confirm-action-dialog";
import {
	closeCommandMenu,
	focusReturnTarget,
	getPanelNavigate,
	openCommandMenu,
	toggleCommandMenu,
	useCommandMenuOpen,
} from "./menu-store";
import { loadRecent, pushRecent, saveRecent } from "./recent";
import { isCommandMenuShortcut, isInsideCodeEditor } from "./shortcut";
import { Key, ShortcutHint } from "./shortcut-hint";
import {
	focusConsoleInputWhenReady,
	useServerActions,
} from "./use-server-actions";

const ICONS: Record<CommandIcon, LucideIcon> = {
	account: ShieldCheck,
	activity: Activity,
	assistant: Bot,
	audit: ScrollText,
	backup: Archive,
	console: Terminal,
	copy: Copy,
	dashboard: LayoutDashboard,
	data: FileDown,
	deploy: Rocket,
	docs: BookOpen,
	files: Folder,
	key: KeyRound,
	kill: Skull,
	mods: Puzzle,
	operator: Shield,
	overview: Gauge,
	players: Users,
	restart: RotateCw,
	schedules: CalendarClock,
	server: Server,
	settings: Settings,
	sftp: HardDriveUpload,
	sleep: Moon,
	start: Play,
	status: Activity,
	stop: Square,
	support: LifeBuoy,
	wake: Sunrise,
	webhook: Webhook,
	worlds: Globe,
};

const KIND_LABELS: Record<CommandGroupId, string> = {
	account: "Page",
	actions: "Action",
	help: "Page",
	pages: "Page",
	servers: "Server",
	tabs: "Go to",
};

/**
 * Data already in the query cache for `queryKey`, kept current while the
 * menu is open. Never starts a request.
 */
function useCachedData<T>(queryKey: QueryKey | null): T | undefined {
	const queryClient = useQueryClient();
	const subscribe = useCallback(
		(onChange: () => void) => queryClient.getQueryCache().subscribe(onChange),
		[queryClient]
	);
	const getSnapshot = () =>
		queryKey ? queryClient.getQueryData<T>(queryKey) : undefined;
	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function MenuItem({
	entry,
	onSelect,
}: {
	entry: CommandEntry;
	onSelect: (entry: CommandEntry) => void;
}) {
	const Icon = ICONS[entry.icon];
	const select = useCallback(() => onSelect(entry), [entry, onSelect]);
	return (
		<CommandItem
			className="gap-2.5 py-2 text-sm"
			onSelect={select}
			value={entry.id}
		>
			<Icon aria-hidden className="text-muted-foreground" />
			<span className="min-w-0 truncate">{entry.label}</span>
			{entry.detail ? (
				<span className="min-w-0 truncate text-muted-foreground text-xs">
					{entry.detail}
				</span>
			) : null}
			<CommandShortcut className="shrink-0 tracking-normal">
				{KIND_LABELS[entry.group]}
			</CommandShortcut>
		</CommandItem>
	);
}

interface MenuBodyProps {
	/** Close the menu, then run `after` once it has fully closed (focus stays where `after` puts it). */
	closeThen: (after?: () => void) => void;
	onConfirm: (pending: PendingConfirm) => void;
}

/** The open menu. Mounted only while open, so it reads the cache only then. */
function MenuBody({ closeThen, onConfirm }: MenuBodyProps) {
	const router = useRouter();
	const pathname = usePathname();
	const currentServerId = serverIdFromPath(pathname);
	const runAction = useServerActions();

	const list = useCachedData<{ servers: GameServerDto[] }>(queryKeys.servers);
	const current = useCachedData<GameServerDto>(
		currentServerId ? queryKeys.server(currentServerId) : null
	);
	const account = useCachedData<AccountDto>(queryKeys.account);
	const catalog = useCachedData<CatalogResponse>(queryKeys.catalog);

	const servers = useMemo(
		() => mergeServers(list?.servers, current),
		[list, current]
	);
	const isAdmin = Boolean(account?.isAdmin);
	const sftp = Boolean(catalog?.features?.sftp);
	const entries = useMemo(
		() => buildEntries(servers, { docsUrl: DOCS_URL, isAdmin, sftp }),
		[servers, isAdmin, sftp]
	);

	const [recent, setRecent] = useState(loadRecent);
	const [search, setSearch] = useState("");
	const sections = useMemo(
		() =>
			buildSections({
				currentServerId,
				entries,
				query: search,
				recentIds: recent,
			}),
		[currentServerId, entries, search, recent]
	);
	const resultCount = sections.reduce(
		(sum, section) => sum + section.items.length,
		0
	);

	const navigate = useCallback(
		(href: string) => {
			const panelNavigate = getPanelNavigate();
			if (panelNavigate) {
				panelNavigate(href);
			} else {
				router.push(href as Route);
			}
		},
		[router]
	);

	const onSelect = useCallback(
		(entry: CommandEntry) => {
			if (isRecentWorthy(entry)) {
				const next = pushRecent(recent, entry.id);
				setRecent(next);
				saveRecent(next);
			}
			const { run } = entry;
			if (run.kind === "navigate") {
				closeThen();
				navigate(run.href);
				return;
			}
			if (run.kind === "site") {
				closeThen();
				window.location.assign(run.href);
				return;
			}
			const server = servers.find((item) => item.id === run.serverId);
			if (!server) {
				return;
			}
			if (run.action === "console") {
				closeThen(focusConsoleInputWhenReady);
				navigate(`${routes.server(server.id)}/console`);
				return;
			}
			if (CONFIRM_ACTIONS.has(run.action)) {
				const action = run.action as ConfirmAction;
				closeThen(() => onConfirm({ action, server }));
				return;
			}
			// Runs inside the key or click handler, which the clipboard needs.
			runAction(server, run.action);
			closeThen();
		},
		[closeThen, navigate, onConfirm, recent, runAction, servers]
	);

	return (
		<Command
			className="bg-transparent"
			label="Command menu"
			loop
			shouldFilter={false}
		>
			<CommandInput
				className="h-11 text-sm"
				onValueChange={setSearch}
				placeholder="Search servers, pages and actions"
				value={search}
			/>
			<CommandList className="max-h-[min(60vh,26rem)] p-1">
				<CommandEmpty>
					{servers.length === 0 && !search.trim()
						? "Nothing to show yet."
						: "No matches. Try a server name or an action such as restart."}
				</CommandEmpty>
				{sections.map((section) => (
					<CommandGroup heading={section.heading} key={section.id}>
						{section.items.map((entry) => (
							<MenuItem entry={entry} key={entry.id} onSelect={onSelect} />
						))}
					</CommandGroup>
				))}
			</CommandList>
			<p aria-live="polite" className="sr-only">
				{search.trim()
					? `${resultCount} result${resultCount === 1 ? "" : "s"}`
					: ""}
			</p>
			<div
				aria-hidden
				className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t px-3 py-2 text-[11px] text-muted-foreground"
			>
				<span className="inline-flex items-center gap-1">
					<Key>↑</Key>
					<Key>↓</Key> move
				</span>
				<span className="inline-flex items-center gap-1">
					<Key>Enter</Key> select
				</span>
				<span className="inline-flex items-center gap-1">
					<Key>Esc</Key> close
				</span>
				<span className="ml-auto hidden items-center gap-1 sm:inline-flex">
					<ShortcutHint /> open or close
				</span>
			</div>
		</Command>
	);
}

/**
 * Keyboard command menu (Ctrl+K or Cmd+K) for signed-in users: jump to any
 * server, panel tab or page, and run server actions. Mounted once in the
 * root layout; renders nothing while signed out.
 */
export function CommandMenu() {
	const { data: session } = authClient.useSession();
	const signedIn = Boolean(session?.user);
	const open = useCommandMenuOpen();
	const [confirm, setConfirm] = useState<{
		open: boolean;
		pending: PendingConfirm | null;
	}>({ open: false, pending: null });
	const runAction = useServerActions();
	const afterCloseRef = useRef<(() => void) | null>(null);

	useEffect(() => {
		if (!signedIn) {
			closeCommandMenu();
			return;
		}
		const onKeyDown = (event: KeyboardEvent) => {
			if (!isCommandMenuShortcut(event) || isInsideCodeEditor(event.target)) {
				return;
			}
			event.preventDefault();
			toggleCommandMenu();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [signedIn]);

	const onOpenChange = useCallback((next: boolean) => {
		if (next) {
			openCommandMenu();
		} else {
			closeCommandMenu();
		}
	}, []);
	const onOpenChangeComplete = useCallback((isOpen: boolean) => {
		if (isOpen) {
			return;
		}
		const after = afterCloseRef.current;
		afterCloseRef.current = null;
		after?.();
	}, []);
	const closeThen = useCallback((after?: () => void) => {
		afterCloseRef.current = after ?? null;
		closeCommandMenu();
	}, []);
	// Back to where focus was before opening, unless a follow-up (console
	// box, confirm dialog) takes focus next.
	const finalFocus = useCallback(() => {
		if (afterCloseRef.current) {
			return false;
		}
		return focusReturnTarget() ?? true;
	}, []);

	const askConfirm = useCallback(
		(pending: PendingConfirm) => setConfirm({ open: true, pending }),
		[]
	);
	const cancelConfirm = useCallback(
		() => setConfirm((prev) => ({ ...prev, open: false })),
		[]
	);
	const runConfirmed = useCallback(
		(pending: PendingConfirm) => {
			setConfirm((prev) => ({ ...prev, open: false }));
			runAction(pending.server, pending.action);
		},
		[runAction]
	);

	if (!signedIn) {
		return null;
	}

	return (
		<>
			<Dialog
				onOpenChange={onOpenChange}
				onOpenChangeComplete={onOpenChangeComplete}
				open={open}
			>
				<DialogContent
					className="top-[12vh] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl"
					finalFocus={finalFocus}
					showCloseButton={false}
				>
					<DialogTitle className="sr-only">Command menu</DialogTitle>
					<DialogDescription className="sr-only">
						Type to find a server, a page or an action. Use the up and down
						arrows to move, Enter to select and Escape to close.
					</DialogDescription>
					<MenuBody closeThen={closeThen} onConfirm={askConfirm} />
				</DialogContent>
			</Dialog>
			<ConfirmActionDialog
				onCancel={cancelConfirm}
				onConfirm={runConfirmed}
				open={confirm.open}
				pending={confirm.pending}
			/>
		</>
	);
}
