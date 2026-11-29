"use client";

import { supportsWorlds } from "@alchemy/shared/worlds";
import {
	Activity,
	Archive,
	Bot,
	CalendarClock,
	Copy,
	Folder,
	Gauge,
	Globe,
	type LucideIcon,
	Play,
	Puzzle,
	RotateCw,
	Settings,
	Square,
	SquareTerminal,
	Sunrise,
	Users,
} from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useMemo } from "react";
import { toast } from "sonner";

import { type PaletteCommand, paletteStore } from "@/lib/command-palette";
import { errorMessage } from "@/lib/errors";
import { canSeeTab } from "@/lib/panel/access";
import { ADDRESS_COPIED_EVENT } from "@/lib/panel/getting-started";
import { visiblePowerActions } from "@/lib/panel/live-state";
import {
	GO_KEY,
	GO_TIMEOUT_MS,
	isTypingTarget,
	PANEL_SECTIONS,
	sectionHref,
	segmentOf,
} from "@/lib/panel/sections";
import { useServerSocket } from "@/lib/panel/use-server-socket";
import { type ShortcutGroup, shortcutStore } from "@/lib/shortcuts";

import { agentAvailable, usePanel, usePanelNavigation } from "./panel-context";
import { usePanelActions } from "./use-panel-actions";

const SECTION_ICONS: Record<string, LucideIcon> = {
	"": Gauge,
	activity: Activity,
	assistant: Bot,
	backups: Archive,
	console: SquareTerminal,
	files: Folder,
	mods: Puzzle,
	players: Users,
	schedules: CalendarClock,
	settings: Settings,
	worlds: Globe,
};

const POWER_COMMANDS = {
	restart: { icon: RotateCw, label: "Restart the server" },
	start: { icon: Play, label: "Start the server" },
	stop: { icon: Square, label: "Stop the server" },
} as const;

/** What starts a console command in the palette, as in "> say hello". */
const CONSOLE_PREFIX = ">";

/**
 * Keyboard access to the open server: adds its sections and power actions
 * to the command palette, and listens for "g then a letter" to change
 * section. Renders nothing.
 */
export function PanelCommands() {
	const { access, basePath, can, game, server } = usePanel();
	const { navigate } = usePanelNavigation();
	const socket = useServerSocket();
	const pathname = usePathname();
	const { power, wake, busy } = usePanelActions(server);
	const runPower = power.mutate;
	const runWake = wake.mutate;
	const powerState = socket.powerState ?? server.powerState;

	const sections = useMemo(
		() =>
			PANEL_SECTIONS.filter(
				(section) =>
					canSeeTab(access, section.segment) &&
					(section.segment !== "worlds" || supportsWorlds(game.id))
			),
		[access, game.id]
	);
	const current = segmentOf(pathname, basePath);
	const currentLabel =
		sections.find((section) => section.segment === current)?.label ??
		"Overview";

	// A browser tab per server is common: name the tab after the server.
	useEffect(() => {
		document.title = `${server.name} · ${currentLabel} · Alchemy`;
	}, [currentLabel, server.name]);

	useEffect(() => paletteStore.setNavigate(navigate), [navigate]);

	const canPower = can("power");
	const live = server.status === "active" && agentAvailable(server);
	const asleep = server.status === "hibernated";
	const address = server.connectAddress;

	const commands = useMemo<PaletteCommand[]>(() => {
		const list: PaletteCommand[] = [];
		if (canPower && live) {
			for (const action of visiblePowerActions(powerState)) {
				const { icon: Icon, label } = POWER_COMMANDS[action];
				list.push({
					disabled: busy,
					icon: <Icon />,
					id: `power-${action}`,
					keywords: "power reboot",
					label,
					run: () => runPower(action),
				});
			}
		}
		if (canPower && asleep) {
			list.push({
				disabled: busy,
				icon: <Sunrise />,
				id: "power-wake",
				keywords: "power start resume",
				label: "Wake the server",
				run: () => runWake(),
			});
		}
		if (address) {
			list.push({
				hint: address,
				icon: <Copy />,
				id: "copy-address",
				keywords: "ip connect join share",
				label: "Copy address",
				run: () => {
					navigator.clipboard.writeText(address).then(
						() => {
							toast.success("Address copied");
							window.dispatchEvent(new Event(ADDRESS_COPIED_EVENT));
						},
						() => toast.error("Could not access the clipboard")
					);
				},
			});
		}
		for (const section of sections) {
			const Icon = SECTION_ICONS[section.segment] ?? Gauge;
			list.push({
				icon: <Icon />,
				id: `section-${section.segment || "overview"}`,
				label: section.label,
				run: () => navigate(sectionHref(basePath, section.segment)),
				shortcut: [GO_KEY.toUpperCase(), section.key.toUpperCase()],
			});
		}
		return list;
	}, [
		address,
		asleep,
		basePath,
		busy,
		canPower,
		live,
		navigate,
		powerState,
		runPower,
		runWake,
		sections,
	]);

	// "> say hello" in the palette sends the command from any tab.
	const canWrite = can("console.write");
	const running = powerState === "running" || powerState === "starting";
	const { sendCommand, echoCommand } = socket;
	const fromQuery = useMemo(() => {
		if (!(canWrite && live)) {
			return;
		}
		return (query: string): PaletteCommand[] => {
			if (!query.startsWith(CONSOLE_PREFIX)) {
				return [];
			}
			const command = query.slice(CONSOLE_PREFIX.length).trim();
			if (!command) {
				return [
					{
						disabled: true,
						icon: <SquareTerminal />,
						id: "console-send",
						label: "Type the console command to send",
						run: () => undefined,
					},
				];
			}
			return [
				{
					disabled: !running,
					hint: running ? undefined : "The server is not running",
					icon: <SquareTerminal />,
					id: "console-send",
					label: `Send to console: ${command}`,
					run: () => {
						sendCommand(command).then(
							() => {
								echoCommand(command);
								toast.success(`Sent: ${command}`);
							},
							(error: unknown) =>
								toast.error(`Command failed: ${errorMessage(error)}`)
						);
					},
				},
			];
		};
	}, [canWrite, echoCommand, live, running, sendCommand]);

	useEffect(
		() =>
			paletteStore.register({
				commands,
				fromQuery,
				heading: server.name,
				id: "server",
				order: 10,
				queryHint: fromQuery
					? `type ${CONSOLE_PREFIX} to send a console command`
					: undefined,
			}),
		[commands, fromQuery, server.name]
	);

	const shortcuts = useMemo<ShortcutGroup>(
		() => ({
			heading: "Go to a section",
			id: "panel-sections",
			items: sections.map((section) => ({
				keys: [GO_KEY.toUpperCase(), section.key.toUpperCase()],
				label: section.label,
			})),
			order: 50,
		}),
		[sections]
	);
	useEffect(() => shortcutStore.register(shortcuts), [shortcuts]);

	useEffect(() => {
		let armedAt = 0;
		const onKey = (event: KeyboardEvent) => {
			if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) {
				return;
			}
			if (isTypingTarget(event.target as Element | null)) {
				armedAt = 0;
				return;
			}
			const key = event.key.toLowerCase();
			if (armedAt && Date.now() - armedAt < GO_TIMEOUT_MS) {
				armedAt = 0;
				const section = sections.find((entry) => entry.key === key);
				if (section) {
					event.preventDefault();
					navigate(sectionHref(basePath, section.segment));
				}
				return;
			}
			armedAt = key === GO_KEY ? Date.now() : 0;
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [basePath, navigate, sections]);

	return null;
}
