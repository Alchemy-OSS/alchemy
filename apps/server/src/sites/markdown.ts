import {
	isSiteBlockName,
	isValidSiteFileName,
	SITE_CALLOUT_KINDS,
	SITE_CONTAINER_BLOCKS,
	SITE_FILES_PATH,
	type SiteBlockName,
	type SiteCalloutKind,
	siteFilePath,
} from "@alchemy/shared/sites";

/**
 * Markdown to HTML for customer pages.
 *
 * Nothing here parses HTML or Markdown by hand. Two parts of the Bun
 * runtime do the work:
 *
 *   1. `Bun.markdown.html` with raw HTML switched off (`noHtmlBlocks`,
 *      `noHtmlSpans`): a tag typed into a page comes out as text
 *      (`&lt;script&gt;`), it never becomes an element.
 *   2. `HTMLRewriter` (the lol-html parser) walks the result and applies an
 *      allow-list: unknown elements are dropped with their content, every
 *      attribute not on the list is removed, links may only go to http,
 *      https, mailto or the site itself, and images may only load the
 *      site's own uploaded files.
 *
 * The second part is what removes `javascript:` and `data:` URLs, because
 * a Markdown link accepts any URL. It is also a second net under the
 * first: if the parser ever let a tag through, the allow-list still drops
 * `script`, `iframe`, `style`, event attributes and the rest.
 */

const MARKDOWN_OPTIONS: Bun.markdown.Options = {
	autolinks: true,
	headings: { ids: true },
	noHtmlBlocks: true,
	noHtmlSpans: true,
	strikethrough: true,
	tables: true,
	tagFilter: true,
	tasklists: true,
};

/** Bun's HTML rewriter (a global of the runtime). */
const Rewriter = globalThis.HTMLRewriter;

/** `rel` of every link in customer text. */
export const SITE_LINK_REL = "nofollow ugc noopener";

/** Origin used only to resolve relative URLs while checking them. Never contacted. */
const CHECK_ORIGIN = "https://site.invalid";
const LINK_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

const HEADINGS = ["h1", "h2", "h3", "h4", "h5", "h6"];

/**
 * Elements a page may contain, and for each the attributes it may keep.
 * `a`, `img` and `input` get extra checks in {@link applyPolicy}.
 */
const ALLOWED: Readonly<Record<string, readonly string[]>> = {
	a: ["href", "title"],
	blockquote: [],
	br: [],
	code: ["class"],
	del: [],
	em: [],
	hr: [],
	img: ["src", "alt", "title"],
	input: ["type", "disabled", "checked"],
	li: ["class"],
	ol: ["start"],
	p: [],
	pre: [],
	strong: [],
	table: [],
	tbody: [],
	td: ["align"],
	th: ["align"],
	thead: [],
	tr: [],
	ul: [],
	...Object.fromEntries(HEADINGS.map((tag) => [tag, ["id"]])),
};

const BASIC_ENTITY = /&(amp|quot|lt|gt);/g;
const BASIC_ENTITIES: Record<string, string> = {
	amp: "&",
	gt: ">",
	lt: "<",
	quot: '"',
};
const CODE_CLASS = /^language-[A-Za-z0-9+#.-]{1,32}$/;
const ALIGN = new Set(["left", "center", "right"]);
const DIGITS = /^\d{1,9}$/;
const HEADING_ID_MAX_CHARS = 200;
const WHITESPACE = /\s/;
const TASK_ITEM_CLASS = "task-list-item";

/**
 * The value a browser would read from an attribute the Markdown renderer
 * wrote, or null when it holds a character reference other than the four
 * the renderer itself writes. Refusing instead of decoding keeps this from
 * becoming a second HTML parser: what is checked is exactly what is shown.
 */
function attributeText(raw: string): string | null {
	if (raw.replace(BASIC_ENTITY, "").includes("&")) {
		return null;
	}
	return raw.replace(
		BASIC_ENTITY,
		(_match, name: string) => BASIC_ENTITIES[name] ?? ""
	);
}

/**
 * A link target that is safe to keep, written the way the URL parser reads
 * it (the same parser browsers use, so `java\tscript:` and friends are
 * seen for what they are). Null: drop the `href`.
 */
export function safeLinkHref(raw: string): string | null {
	const text = attributeText(raw);
	if (text === null) {
		return null;
	}
	let url: URL;
	try {
		url = new URL(text, `${CHECK_ORIGIN}/`);
	} catch {
		return null;
	}
	if (!LINK_PROTOCOLS.has(url.protocol)) {
		return null;
	}
	if (url.username !== "" || url.password !== "") {
		return null;
	}
	if (url.origin === CHECK_ORIGIN) {
		// A link inside the site: keep it relative. One that only names a
		// heading (`#rules`) stays on the page it is written on.
		return text.trimStart().startsWith("#")
			? url.hash
			: `${url.pathname}${url.search}${url.hash}`;
	}
	return url.href;
}

/**
 * The public path of an uploaded file when `raw` points at one on the site
 * itself (`/files/<name>`), else null. Images from anywhere else, `data:`
 * images included, are not loaded.
 */
export function ownFilePath(raw: string): string | null {
	const text = attributeText(raw);
	if (text === null) {
		return null;
	}
	let url: URL;
	try {
		url = new URL(text, `${CHECK_ORIGIN}/`);
	} catch {
		return null;
	}
	if (url.origin !== CHECK_ORIGIN || url.search !== "" || url.hash !== "") {
		return null;
	}
	const prefix = `${SITE_FILES_PATH}/`;
	if (!url.pathname.startsWith(prefix)) {
		return null;
	}
	let name: string;
	try {
		name = decodeURIComponent(url.pathname.slice(prefix.length));
	} catch {
		return null;
	}
	return isValidSiteFileName(name) ? siteFilePath(name) : null;
}

function keepAttribute(tag: string, name: string, value: string): boolean {
	switch (name) {
		case "align":
			return ALIGN.has(value);
		case "class":
			return tag === "li" ? value === TASK_ITEM_CLASS : CODE_CLASS.test(value);
		case "id":
			return (
				value.length > 0 &&
				value.length <= HEADING_ID_MAX_CHARS &&
				!WHITESPACE.test(value) &&
				!value.includes("&")
			);
		case "start":
			return DIGITS.test(value);
		default:
			return true;
	}
}

function applyPolicy(element: HTMLRewriterTypes.Element): void {
	const tag = element.tagName.toLowerCase();
	const allowed = ALLOWED[tag];
	if (!allowed) {
		element.remove();
		return;
	}
	// Collected first: attributes are not removed while iterating them.
	const attributes = [...element.attributes];
	for (const [name, value] of attributes) {
		const lower = name.toLowerCase();
		if (!(allowed.includes(lower) && keepAttribute(tag, lower, value))) {
			element.removeAttribute(name);
		}
	}
	if (tag === "a") {
		const href = safeLinkHref(element.getAttribute("href") ?? "");
		if (href === null) {
			element.removeAttribute("href");
		} else {
			element.setAttribute("href", Bun.escapeHTML(href));
			element.setAttribute("rel", SITE_LINK_REL);
		}
		return;
	}
	if (tag === "img") {
		const src = ownFilePath(element.getAttribute("src") ?? "");
		if (src === null) {
			// Not one of the site's own files: show the alt text instead.
			element.replace(attributeText(element.getAttribute("alt") ?? "") ?? "", {
				html: false,
			});
			return;
		}
		element.setAttribute("src", Bun.escapeHTML(src));
		element.setAttribute("loading", "lazy");
		return;
	}
	if (tag === "input") {
		// Only the read-only checkbox of a task list.
		if (element.getAttribute("type") !== "checkbox") {
			element.remove();
			return;
		}
		element.setAttribute("disabled", "");
	}
}

/** Render Markdown (no blocks) to HTML that passed the allow-list. */
export function renderMarkdown(source: string): string {
	const html = Bun.markdown.html(source, MARKDOWN_OPTIONS);
	return new Rewriter()
		.on("*", { element: applyPolicy })
		.onDocument({
			comments(comment) {
				comment.remove();
			},
			doctype(doctype) {
				doctype.remove();
			},
		})
		.transform(html);
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

/** Most blocks rendered on one page; lines after that stay plain text. */
export const MAX_BLOCKS_PER_PAGE = 40;

export type PageSegment =
	| { kind: "markdown"; text: string }
	| {
			block: SiteBlockName;
			/** Callout kind (callout only). */
			callout: SiteCalloutKind;
			kind: "block";
			/** Markdown inside a container block ("" for the others). */
			text: string;
	  };

const BLOCK_OPEN = /^:::([a-z][a-z-]{0,31})(?:[ \t]+([a-z]{1,16}))?[ \t]*$/;
const BLOCK_CLOSE = /^:::[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const LINE_BREAK = /\r\n|\r|\n/;

const isCalloutKind = (value: string | undefined): value is SiteCalloutKind =>
	(SITE_CALLOUT_KINDS as readonly string[]).includes(value ?? "");

/**
 * Split a page into Markdown text and blocks. A block starts with a line
 * `:::name` (see `SITE_BLOCKS`); `callout` and `steps` wrap the lines up
 * to a closing `:::` line, the others are that one line. Lines inside a
 * fenced code block are never blocks, an unknown name is left as text, and
 * blocks do not nest.
 */
export function splitPage(source: string): PageSegment[] {
	const splitter = new PageSplitter();
	for (const line of source.split(LINE_BREAK)) {
		splitter.feed(line);
	}
	return splitter.finish();
}

/** Line by line state of {@link splitPage}. */
class PageSplitter {
	private readonly segments: PageSegment[] = [];
	private text: string[] = [];
	private inner: string[] = [];
	private blocks = 0;
	/** The opening mark of the code fence we are inside, if any. */
	private fence: string | null = null;
	private open: { block: SiteBlockName; callout: SiteCalloutKind } | null =
		null;

	feed(line: string): void {
		if (this.feedFence(line)) {
			return;
		}
		if (!this.open) {
			this.feedTopLevel(line);
		} else if (BLOCK_CLOSE.test(line)) {
			this.closeBlock();
		} else {
			this.inner.push(line);
		}
	}

	finish(): PageSegment[] {
		this.closeBlock();
		this.flushText();
		return this.segments;
	}

	private keep(line: string): void {
		(this.open ? this.inner : this.text).push(line);
	}

	/** Handles a line that opens, continues or closes a code fence. */
	private feedFence(line: string): boolean {
		const mark = FENCE.exec(line)?.[1];
		if (this.fence) {
			// Only a fence of the same character, at least as long as the
			// opening one, ends it.
			if (mark?.[0] === this.fence[0] && mark.length >= this.fence.length) {
				this.fence = null;
			}
			this.keep(line);
			return true;
		}
		if (mark) {
			this.fence = mark;
			this.keep(line);
			return true;
		}
		return false;
	}

	private feedTopLevel(line: string): void {
		const match = BLOCK_OPEN.exec(line);
		const name = match?.[1] ?? "";
		if (
			!(match && isSiteBlockName(name)) ||
			this.blocks >= MAX_BLOCKS_PER_PAGE
		) {
			this.text.push(line);
			return;
		}
		this.blocks += 1;
		this.flushText();
		const callout = isCalloutKind(match[2]) ? match[2] : "info";
		if (SITE_CONTAINER_BLOCKS.includes(name)) {
			this.open = { block: name, callout };
		} else {
			this.segments.push({ block: name, callout, kind: "block", text: "" });
		}
	}

	private flushText(): void {
		if (this.text.length > 0) {
			this.segments.push({ kind: "markdown", text: this.text.join("\n") });
			this.text = [];
		}
	}

	private closeBlock(): void {
		if (this.open) {
			this.segments.push({
				...this.open,
				kind: "block",
				text: this.inner.join("\n"),
			});
			this.open = null;
			this.inner = [];
		}
	}
}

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
