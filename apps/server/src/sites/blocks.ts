import { siteFilePath } from "@alchemy/shared/site-files";

import {
	type PageSegment,
	renderMarkdown,
	SITE_LINK_REL,
	splitPage,
} from "./markdown";

/**
 * The data blocks of a site page (server status, how to join, files,
 * callouts, steps) as fixed HTML, and a whole page body with them.
 */

/** What the data blocks show. Read from the server record and the site's file list, never from the agent. */
export interface SiteBlockContext {
	files: readonly { name: string; sizeBytes: number }[];
	server: {
		/** Address players connect to; null when the server has none yet. */
		address: string | null;
		/** The server wakes up when a player connects. */
		autoWake: boolean;
		gameName: string;
		name: string;
		state: "online" | "starting" | "asleep" | "offline";
	};
}

const STATE_TEXT: Record<SiteBlockContext["server"]["state"], string> = {
	asleep: "Asleep",
	offline: "Offline",
	online: "Online",
	starting: "Starting",
};

const esc = (value: string): string => Bun.escapeHTML(value);

const UNITS = ["B", "KB", "MB", "GB"] as const;
const UNIT_STEP = 1024;

/** A file size for people ("12.3 MB"). */
export function formatFileSize(bytes: number): string {
	let value = Math.max(0, bytes);
	let unit = 0;
	while (value >= UNIT_STEP && unit < UNITS.length - 1) {
		value /= UNIT_STEP;
		unit += 1;
	}
	const text =
		unit === 0 || value >= 100 ? String(Math.round(value)) : value.toFixed(1);
	return `${text} ${UNITS[unit]}`;
}

function statusBlock(server: SiteBlockContext["server"]): string {
	return `<div class="card status status-${server.state}"><span class="dot" aria-hidden="true"></span><div><strong>${esc(server.name)}</strong><span>${esc(server.gameName)} server, ${STATE_TEXT[server.state].toLowerCase()}</span></div></div>\n`;
}

function asleepNote(server: SiteBlockContext["server"]): string {
	if (server.state !== "asleep") {
		return "";
	}
	return server.autoWake
		? "<p>The server is asleep and wakes up when you connect.</p>"
		: "<p>The server is asleep right now.</p>";
}

function joinBlock(server: SiteBlockContext["server"]): string {
	const address = server.address
		? `<li>Connect to <code>${esc(server.address)}</code>.</li>`
		: "<li>The address is shown here once the server has one.</li>";
	return `<div class="card join"><h3>How to join</h3><ol><li>Open ${esc(server.gameName)}.</li>${address}</ol>${asleepNote(server)}</div>\n`;
}

function filesBlock(files: SiteBlockContext["files"]): string {
	if (files.length === 0) {
		return '<div class="card files"><p>No files yet.</p></div>\n';
	}
	const rows = files
		.map(
			(file) =>
				`<li><a href="${esc(siteFilePath(file.name))}" rel="${SITE_LINK_REL}">${esc(file.name)}</a><span>${esc(formatFileSize(file.sizeBytes))}</span></li>`
		)
		.join("");
	return `<div class="card files"><ul>${rows}</ul></div>\n`;
}

function renderBlock(
	segment: Extract<PageSegment, { kind: "block" }>,
	context: SiteBlockContext
): string {
	switch (segment.block) {
		case "callout":
			return `<div class="callout callout-${segment.callout}">\n${renderMarkdown(segment.text)}</div>\n`;
		case "steps":
			return `<div class="steps">\n${renderMarkdown(segment.text)}</div>\n`;
		case "server-status":
			return statusBlock(context.server);
		case "how-to-join":
			return joinBlock(context.server);
		case "files":
			return filesBlock(context.files);
		default:
			// ban-list: no stored ban data exists yet (see the report, "Not built").
			return '<div class="card bans"><p>The ban list is not available yet.</p></div>\n';
	}
}

/**
 * Render a whole page body: Markdown through {@link renderMarkdown}, blocks
 * as fixed HTML from this file. Every value placed into block HTML goes
 * through `Bun.escapeHTML`.
 */
export function renderPage(source: string, context: SiteBlockContext): string {
	return splitPage(source)
		.map((segment) =>
			segment.kind === "markdown"
				? renderMarkdown(segment.text)
				: renderBlock(segment, context)
		)
		.join("");
}
