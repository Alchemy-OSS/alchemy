import {
	Activity,
	Archive,
	Blocks,
	Bot,
	CalendarClock,
	Folder,
	Gauge,
	Globe,
	type LucideIcon,
	Puzzle,
	Settings,
	SquareTerminal,
	Users,
} from "lucide-react";

/**
 * The icon of each server panel section, by segment ("" is the Overview).
 * Shared by the command palette and the phone's bottom bar.
 */
export const SECTION_ICONS: Readonly<Record<string, LucideIcon>> = {
	"": Gauge,
	activity: Activity,
	addons: Blocks,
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
