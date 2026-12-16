/**
 * Screens of the real panel, taken from a running server and stored in
 * `public/screens` (see `public/screens/README.md` for how to retake them).
 * Each has a desktop and a phone take, in light and dark. Plain data, so the
 * home page carousel and the brand page share one set of descriptions.
 */
export const SCREENS = [
	{
		alt: "The Servers page: three servers in a list, each with its address, status, players online and memory, and buttons to restart, stop or wake it.",
		id: "dashboard",
		label: "Servers",
		note: "Every server you own, with its address and who is on it.",
	},
	{
		alt: "The Overview tab of a Minecraft server: live CPU, memory, disk and players, the latest console lines, who is online, the last backup and the next scheduled task.",
		id: "overview",
		label: "Overview",
		note: "How the server is doing right now, on one page.",
	},
	{
		alt: "The Console tab: the live server log with search, filters and a command line under it.",
		id: "console",
		label: "Console",
		note: "The live log, and a line to type commands into.",
	},
	{
		alt: "The Files tab: the server's folders and files with size and date, a search box, and buttons to upload and create.",
		id: "files",
		label: "Files",
		note: "Upload, edit and search the server's files in the browser.",
	},
	{
		alt: "The Backups tab: three backups with their size and age, a Restore button on each, and a Create backup button.",
		id: "backups",
		label: "Backups",
		note: "Save the world before anything risky. Restore in one click.",
	},
] as const;
