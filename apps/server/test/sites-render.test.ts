import { describe, expect, test } from "bun:test";

import { SITE_DEFAULT_ACCENT } from "@alchemy/shared/sites";
import { formatFileSize, renderPage } from "../src/sites/blocks";
import {
	previewPolicy,
	renderSiteDocument,
	renderTakedownDocument,
	reportHref,
	type SiteDocumentInput,
} from "../src/sites/document";
import {
	MAX_BLOCKS_PER_PAGE,
	ownFilePath,
	renderMarkdown,
	safeLinkHref,
	splitPage,
} from "../src/sites/markdown";
import { safeAccent, siteCss } from "../src/sites/theme";

const CONTEXT: Parameters<typeof renderPage>[1] = {
	files: [
		{ name: "de_arena.bsp.bz2", sizeBytes: 12_900_000 },
		{ name: "rules.pdf", sizeBytes: 2048 },
	],
	server: {
		address: "play.example.test:25565",
		autoWake: true,
		gameName: "Minecraft",
		name: "Red Rock",
		state: "online",
	},
};

interface SeenElement {
	attributes: [string, string][];
	tag: string;
}

/** Every element of some HTML with its attributes, as an HTML parser sees them. */
function elementsOf(html: string): SeenElement[] {
	const seen: SeenElement[] = [];
	new HTMLRewriter()
		.on("*", {
			element(element) {
				seen.push({
					attributes: [...element.attributes],
					tag: element.tagName.toLowerCase(),
				});
			},
		})
		.transform(html);
	return seen;
}

const PAGE_TAGS = new Set([
	"a",
	"blockquote",
	"br",
	"code",
	"del",
	"div",
	"em",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"hr",
	"img",
	"input",
	"li",
	"ol",
	"p",
	"pre",
	"span",
	"strong",
	"table",
	"tbody",
	"td",
	"th",
	"thead",
	"tr",
	"ul",
]);
const PAGE_ATTRIBUTES = new Set([
	"align",
	"alt",
	"aria-hidden",
	"checked",
	"class",
	"disabled",
	"href",
	"id",
	"loading",
	"rel",
	"src",
	"start",
	"title",
	"type",
]);
const SAFE_HREF = /^(?:https?:\/\/|mailto:|\/(?!\/)|#|\?)/;
const SAFE_SRC = /^\/files\/[A-Za-z0-9._-]+$/;
const RAW_TAG =
	/<\s*(?:script|iframe|style|svg|math|object|embed|form|link|meta|base|body|html|details|video|audio|frame|textarea|button|select)\b/i;

/** What must hold for any rendered page, whatever the customer typed. */
function expectSafe(html: string): void {
	expect(html).not.toMatch(RAW_TAG);
	for (const element of elementsOf(html)) {
		expect(PAGE_TAGS.has(element.tag)).toBe(true);
		for (const [name, value] of element.attributes) {
			const lower = name.toLowerCase();
			expect(PAGE_ATTRIBUTES.has(lower)).toBe(true);
			expect(lower.startsWith("on")).toBe(false);
			if (lower === "href") {
				expect(value).toMatch(SAFE_HREF);
			}
			if (lower === "src") {
				expect(value).toMatch(SAFE_SRC);
			}
		}
		if (element.tag === "input") {
			const names = element.attributes.map(([name]) => name);
			expect(names).toContain("disabled");
			expect(element.attributes).toContainEqual(["type", "checkbox"]);
		}
	}
}

const HOSTILE_PAGES: readonly [string, string][] = [
	["a script tag", "<script>alert(1)</script>"],
	["a script tag in a paragraph", "hello <script>alert(1)</script> world"],
	[
		"a script tag with a source",
		'<script src="https://evil.example/x.js"></script>',
	],
	["an upper case script tag", "<SCRIPT>alert(1)</SCRIPT>"],
	["a broken script tag", "<scr<script>ipt>alert(1)</scr</script>ipt>"],
	["an image with an error handler", "<img src=x onerror=alert(1)>"],
	["an svg with a load handler", "<svg/onload=alert(1)>"],
	["a frame with a script URL", '<iframe src="javascript:alert(1)"></iframe>'],
	["a raw link with a script URL", '<a href="javascript:alert(1)">x</a>'],
	[
		"an inline style",
		'<div style="background:url(javascript:alert(1))">x</div>',
	],
	["a body tag", "<body onload=alert(1)>"],
	["a details handler", "<details open ontoggle=alert(1)>x</details>"],
	["a style sheet", "<style>*{background:url(https://evil.example/x)}</style>"],
	["a link tag", "<link rel=stylesheet href=https://evil.example/x.css>"],
	[
		"a refresh",
		'<meta http-equiv=refresh content="0;url=https://evil.example">',
	],
	["a base tag", '<base href="https://evil.example/">'],
	[
		"a form",
		'<form action="https://evil.example"><input name=q><button>go</button></form>',
	],
	["an object and an embed", '<object data="x.swf"></object><embed src=x>'],
	[
		"math with a link",
		'<math><mi xlink:href="javascript:alert(1)">x</mi></math>',
	],
	["a comment that hides a tag", "<!-- --><script>alert(1)</script><!-- -->"],
	["a script link", "[x](javascript:alert(1))"],
	["a mixed case script link", "[x](JaVaScRiPt:alert(1))"],
	["a script link with a tab", "[x](java\tscript:alert(1))"],
	["a script link with a line break", "[x](java\nscript:alert(1))"],
	["a script link with a decimal reference", "[x](&#106;avascript:alert(1))"],
	["a script link with a hex reference", "[x](&#x6A;avascript:alert(1))"],
	["a script link with a named colon", "[x](javascript&colon;alert(1))"],
	[
		"a script link with a double reference",
		"[x](&amp;#106;avascript:alert(1))",
	],
	["a script link with a leading space", "[x]( javascript:alert(1))"],
	["a script link in angle brackets", "[x](<javascript:alert(1)>)"],
	["a script link with a comment trick", "[x](javascript://%0aalert(1))"],
	["a script link by reference", "[x][y]\n\n[y]: javascript:alert(1)"],
	["a script autolink", "<javascript:alert(1)>"],
	[
		"a data link",
		"[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)",
	],
	["a vbscript link", "[x](vbscript:msgbox(1))"],
	["a file link", "[x](file:///etc/passwd)"],
	["a link with a login", "[x](https://user:pass@evil.example/)"],
	["a script image", "![x](javascript:alert(1))"],
	["an outside image", "![x](https://evil.example/track.gif)"],
	["an outside image without a scheme", "![x](//evil.example/track.gif)"],
	["an outside image with back slashes", "![x](/\\evil.example/track.gif)"],
	["a data image", "![x](data:image/svg+xml;base64,PHN2Zy8+)"],
	["an image path that climbs out", "![x](/files/../../etc/passwd)"],
	["an image path with an encoded climb", "![x](/files/%2e%2e%2fsecret.png)"],
	["an image with a query", "![x](/files/a.png?x=1)"],
	["an image from the panel API", "![x](/api/servers)"],
	["an image alt that breaks out", '![x"onerror="alert(1)](/files/a.png)'],
	[
		"an image title that breaks out",
		'![x](/files/a.png "t\\" onerror=\\"alert(1)")',
	],
	[
		"a link title that breaks out",
		'[x](https://ok.example "t\\" onmouseover=\\"alert(1)")',
	],
	[
		"a link target that breaks out",
		'[x](https://ok.example/"onmouseover="alert(1))',
	],
	["a tag in inline code", "`<script>alert(1)</script>`"],
	[
		"a tag that closes a code block",
		"```js\n</code></pre><script>alert(1)</script>\n```",
	],
	[
		"a code language that breaks out",
		'```js"><script>alert(1)</script>\ncode\n```',
	],
	["a tag in a heading", "# <img src=x onerror=alert(1)>"],
	[
		"tags in a table",
		"| <script>x</script> | b |\n|---|---|\n| <b onclick=x>1</b> | 2 |",
	],
	[
		"a focus handler in a task list",
		"- [x] <input onfocus=alert(1) autofocus>",
	],
	["a tag in a callout", ":::callout warning\n<script>alert(1)</script>\n:::"],
	[
		"a tag as a callout kind",
		":::callout <script>alert(1)</script>\ntext\n:::",
	],
	["a tag as a block name", ":::<script>alert(1)</script>"],
	["a script link in steps", ":::steps\n1. [x](javascript:alert(1))\n:::"],
	["a processing instruction", "<?xml version='1.0'?><?php system('id') ?>"],
	["a CDATA section", "<![CDATA[<script>alert(1)</script>]]>"],
	["a null byte in a tag", "<scr\u0000ipt>alert(1)</scr\u0000ipt>"],
];

describe("hostile pages", () => {
	test.each(HOSTILE_PAGES)(
		"%s never reaches the page as markup",
		(_name, source) => {
			expectSafe(renderPage(source, CONTEXT));
		}
	);

	test("raw HTML is shown as text", () => {
		const html = renderMarkdown("<script>alert(1)</script> and <b>bold</b>");
		expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
		expect(html).toContain("&lt;b&gt;bold&lt;/b&gt;");
	});

	test("a script link keeps its text and loses its target", () => {
		const html = renderMarkdown("[click me](javascript:alert(1))");
		expect(html).toContain(">click me</a>");
		expect(html).not.toContain("javascript:");
		expect(html).not.toContain("href");
	});

	test("a data link loses its target", () => {
		const html = renderMarkdown("[x](data:text/html,<script>1</script>)");
		expect(html).not.toContain("data:");
	});

	test("an outside image is replaced by its alt text", () => {
		const html = renderMarkdown(
			"![Clan <logo>](https://evil.example/track.gif)"
		);
		expect(html).not.toContain("<img");
		expect(html).not.toContain("evil.example");
		expect(html).toContain("Clan &lt;logo&gt;");
	});
});

describe("links", () => {
	test("outside links keep their target and get the rel", () => {
		const html = renderMarkdown(
			"[Discord](https://discord.example/invite?a=1&b=2)"
		);
		expect(html).toContain(
			'<a href="https://discord.example/invite?a=1&amp;b=2" rel="nofollow ugc noopener">Discord</a>'
		);
	});

	test("links inside the site stay relative", () => {
		const html = renderMarkdown(
			"[Rules](/rules#pvp) [Top](#top) [Map](/files/arena.zip)"
		);
		expect(html).toContain('href="/rules#pvp"');
		expect(html).toContain('href="#top"');
		expect(html).toContain('href="/files/arena.zip"');
	});

	test("mail links are kept", () => {
		expect(renderMarkdown("[Mail](mailto:admin@example.test)")).toContain(
			'href="mailto:admin@example.test"'
		);
	});

	test.each([
		["javascript:alert(1)"],
		["JAVASCRIPT:alert(1)"],
		["java\tscript:alert(1)"],
		[" javascript:alert(1)"],
		["data:text/html,x"],
		["vbscript:x"],
		["file:///etc/passwd"],
		["blob:https://x.example/1"],
		["ftp://x.example/a"],
		["https://user:pass@x.example/"],
		["&#106;avascript:alert(1)"],
		["javascript&colon;alert(1)"],
		["https://[bad"],
	])("the link check refuses %p", (href) => {
		expect(safeLinkHref(href)).toBeNull();
	});

	test("the link check reads the four written references and nothing else", () => {
		expect(safeLinkHref("https://a.example/?q=1&amp;b=2")).toBe(
			"https://a.example/?q=1&b=2"
		);
		expect(safeLinkHref("/rules")).toBe("/rules");
	});
});

describe("images", () => {
	test("an uploaded image is kept and loads lazily", () => {
		const html = renderMarkdown('![Logo](/files/logo.png "Our logo")');
		expect(elementsOf(html).find((element) => element.tag === "img")).toEqual({
			attributes: expect.arrayContaining([
				["src", "/files/logo.png"],
				["alt", "Logo"],
				["title", "Our logo"],
				["loading", "lazy"],
			]),
			tag: "img",
		});
	});

	test.each([
		"https://evil.example/a.png",
		"//evil.example/a.png",
		"/\\evil.example/a.png",
		"data:image/png;base64,AAAA",
		"/files/../a.png",
		"/files/%2e%2e%2fa.png",
		"/files/a/b.png",
		"/files/.env",
		"/files/a.png?x=1",
		"/files/a.png#x",
		"/rules",
		"/files/",
		"/files/%",
		"a.png",
	])("the image check refuses %p", (src) => {
		expect(ownFilePath(src)).toBeNull();
	});

	test("the image check accepts a file of the site", () => {
		expect(ownFilePath("/files/logo.png")).toBe("/files/logo.png");
	});
});

describe("markdown features", () => {
	test("tables, task lists, code and strikethrough render", () => {
		const html = renderMarkdown(
			"| a | b |\n|:--|--:|\n| 1 | 2 |\n\n- [x] done\n- [ ] todo\n\n```js\nconst a = 1;\n```\n\n~~gone~~"
		);
		expect(html).toContain('<th align="left">a</th>');
		expect(html).toContain('<td align="right">2</td>');
		expect(html).toContain('<code class="language-js">');
		expect(html).toContain("<del>gone</del>");
		expect(
			elementsOf(html).filter((element) => element.tag === "input")
		).toHaveLength(2);
		expectSafe(html);
	});

	test("headings get ids so a page can link to them", () => {
		expect(renderMarkdown("## Server rules")).toContain(
			'<h2 id="server-rules">Server rules</h2>'
		);
	});
});

describe("blocks", () => {
	test("a callout wraps its Markdown", () => {
		const html = renderPage(
			":::callout warning\nNo **griefing**.\n:::",
			CONTEXT
		);
		expect(html).toContain('<div class="callout callout-warning">');
		expect(html).toContain("<strong>griefing</strong>");
	});

	test("an unknown callout kind falls back to info", () => {
		expect(renderPage(":::callout shouty\nx\n:::", CONTEXT)).toContain(
			'class="callout callout-info"'
		);
	});

	test("steps wrap a numbered list", () => {
		const html = renderPage(":::steps\n1. Install\n2. Join\n:::", CONTEXT);
		expect(html).toContain('<div class="steps">');
		expect(html).toContain("<li>Install</li>");
	});

	test("the status block shows the server name, game and state", () => {
		const html = renderPage(":::server-status", CONTEXT);
		expect(html).toContain('class="card status status-online"');
		expect(html).toContain("<strong>Red Rock</strong>");
		expect(html).toContain("Minecraft server, online");
	});

	test("the join block shows the address and says when the server is asleep", () => {
		expect(renderPage(":::how-to-join", CONTEXT)).toContain(
			"<code>play.example.test:25565</code>"
		);
		const asleep = renderPage(":::how-to-join", {
			...CONTEXT,
			server: { ...CONTEXT.server, state: "asleep" },
		});
		expect(asleep).toContain("asleep and wakes up when you connect");
		const noWake = renderPage(":::how-to-join", {
			...CONTEXT,
			server: { ...CONTEXT.server, autoWake: false, state: "asleep" },
		});
		expect(noWake).toContain("The server is asleep right now.");
		expect(noWake).not.toContain("wakes up");
	});

	test("the join block copes with a server that has no address yet", () => {
		const html = renderPage(":::how-to-join", {
			...CONTEXT,
			server: { ...CONTEXT.server, address: null },
		});
		expect(html).toContain("once the server has one");
		expect(html).not.toContain("<code>");
	});

	test("the files block lists downloads with sizes", () => {
		const html = renderPage(":::files", CONTEXT);
		expect(html).toContain(
			'<a href="/files/de_arena.bsp.bz2" rel="nofollow ugc noopener">de_arena.bsp.bz2</a><span>12.3 MB</span>'
		);
		expect(html).toContain("<span>2.0 KB</span>");
		expect(renderPage(":::files", { ...CONTEXT, files: [] })).toContain(
			"No files yet."
		);
	});

	test("the unreleased ban list block stays plain text", () => {
		const html = renderPage(":::ban-list", CONTEXT);
		expect(html).toContain(":::ban-list");
		expect(html).not.toContain("card bans");
	});

	test("server text is escaped inside blocks", () => {
		const html = renderPage(":::server-status\n\n:::how-to-join", {
			...CONTEXT,
			server: {
				...CONTEXT.server,
				address: '"><script>alert(1)</script>',
				gameName: "<b>game</b>",
				name: "<img src=x onerror=alert(1)>",
			},
		});
		expectSafe(html);
		expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
	});

	test("an unknown block name stays plain text", () => {
		const segments = splitPage(":::script\nalert(1)\n:::");
		expect(segments).toEqual([
			{ kind: "markdown", text: ":::script\nalert(1)\n:::" },
		]);
	});

	test("a block line inside a code fence is not a block", () => {
		const segments = splitPage("```\n:::files\n```\n\n:::files");
		expect(segments.map((segment) => segment.kind)).toEqual([
			"markdown",
			"block",
		]);
		expect(renderPage("```\n:::files\n```", CONTEXT)).toContain(":::files");
	});

	test("a longer fence is not closed by a shorter one inside it", () => {
		const segments = splitPage("````\n```\n:::files\n```\n````");
		expect(segments).toHaveLength(1);
		expect(segments[0]?.kind).toBe("markdown");
	});

	test("a container without a closing line runs to the end of the page", () => {
		expect(splitPage("before\n:::callout\ninside")).toEqual([
			{ kind: "markdown", text: "before" },
			{ block: "callout", callout: "info", kind: "block", text: "inside" },
		]);
	});

	test("blocks do not nest: a block line inside a callout is text", () => {
		const html = renderPage(":::callout\n:::files\n:::", CONTEXT);
		expect(html).not.toContain('class="card files"');
	});

	test("only so many blocks are rendered on one page", () => {
		const source = Array.from(
			{ length: MAX_BLOCKS_PER_PAGE + 5 },
			() => ":::files"
		).join("\n\n");
		const blocks = splitPage(source).filter(
			(segment) => segment.kind === "block"
		);
		expect(blocks).toHaveLength(MAX_BLOCKS_PER_PAGE);
	});

	test("file sizes read well", () => {
		expect(formatFileSize(0)).toBe("0 B");
		expect(formatFileSize(1023)).toBe("1023 B");
		expect(formatFileSize(1536)).toBe("1.5 KB");
		expect(formatFileSize(250 * 1024 * 1024)).toBe("250 MB");
		expect(formatFileSize(3 * 1024 ** 3)).toBe("3.0 GB");
	});
});

const DOCUMENT: SiteDocumentInput = {
	accent: "#4f46e5",
	bodyHtml: "<p>Welcome</p>\n",
	canonical: "https://red-rock.sites.example.test/rules",
	footer: {
		platformUrl: "https://panel.example.test",
		reportHref: "mailto:support@example.test?subject=Report%20site",
	},
	nav: [
		{ current: false, path: "/", title: "Home" },
		{ current: true, path: "/rules", title: "Rules" },
	],
	pageTitle: "Rules",
	siteTitle: "Red Rock",
	tagline: "A friendly survival server",
};

describe("page document", () => {
	test("has the title, nav, body, stylesheet link and footer", () => {
		const html = renderSiteDocument(DOCUMENT);
		expect(html).toContain("<title>Rules | Red Rock</title>");
		expect(html).toContain('<link rel="stylesheet" href="/_alchemy/site.css">');
		expect(html).toContain('<a href="/rules" aria-current="page">Rules</a>');
		expect(html).toContain("<p>Welcome</p>");
		expect(html).toContain(
			'Hosted on <a href="https://panel.example.test" rel="noopener">Alchemy</a>'
		);
		expect(html).toContain(
			'<a href="mailto:support@example.test?subject=Report%20site" rel="nofollow noopener">Report this site</a>'
		);
		expect(html).not.toContain("<style");
		expect(html).not.toContain("<script");
	});

	test("customer titles are escaped everywhere", () => {
		const html = renderSiteDocument({
			...DOCUMENT,
			nav: [
				{ current: false, path: "/", title: "Home" },
				{ current: true, path: "/x", title: '"><script>alert(3)</script>' },
			],
			pageTitle: "</title><script>alert(1)</script>",
			siteTitle: "<img src=x onerror=alert(2)>",
			tagline: '"><script>alert(4)</script>',
		});
		expect(html).not.toContain("<script");
		expect(html).not.toContain("<img");
		for (const element of elementsOf(html)) {
			for (const [name] of element.attributes) {
				expect(name.toLowerCase().startsWith("on")).toBe(false);
			}
		}
	});

	test("a site with one page has no nav", () => {
		const html = renderSiteDocument({
			...DOCUMENT,
			nav: [{ current: true, path: "/", title: "Home" }],
		});
		expect(html).not.toContain("<nav");
	});

	test("a preview carries its own policy, inline style and base address", () => {
		const html = renderSiteDocument({
			...DOCUMENT,
			preview: { baseHref: "https://red-rock.sites.example.test/" },
		});
		expect(html).toContain(
			`<meta http-equiv="Content-Security-Policy" content="default-src &#x27;none&#x27;; style-src &#x27;unsafe-inline&#x27;; img-src https://red-rock.sites.example.test; form-action &#x27;none&#x27;">`
		);
		expect(html).toContain(
			'<base href="https://red-rock.sites.example.test/">'
		);
		expect(html).toContain("<style>");
		expect(html).not.toContain('rel="stylesheet"');
	});

	test("a preview without a site address loads no image at all", () => {
		expect(previewPolicy(null)).toContain("img-src 'none'");
		expect(previewPolicy("not a url")).toContain("img-src 'none'");
	});

	test("the takedown page shows no customer text", () => {
		const html = renderTakedownDocument(DOCUMENT.footer);
		expect(html).toContain("This site is not available");
		expect(html).toContain('<meta name="robots" content="noindex">');
		expect(html).not.toContain("Red Rock");
	});

	test("the report link is a mail to support, else the support page, else nothing", () => {
		expect(
			reportHref({
				host: "red-rock.sites.example.test",
				publicWebUrl: "https://panel.example.test",
				supportEmail: "support@example.test",
			})
		).toBe(
			"mailto:support@example.test?subject=Report%20site%20red-rock.sites.example.test"
		);
		expect(
			reportHref({
				host: "x.example.test",
				publicWebUrl: "https://panel.example.test",
				supportEmail: null,
			})
		).toBe("https://panel.example.test/support");
		expect(
			reportHref({ host: "x", publicWebUrl: null, supportEmail: null })
		).toBeNull();
	});
});

describe("theme", () => {
	test("the stylesheet carries the accent colour", () => {
		expect(siteCss("#aa0000")).toContain("--accent:#aa0000");
	});

	test.each([
		"red",
		"#fff",
		"#aa0000;}body{display:none",
		"url(https://evil.example/x)",
		"</style><script>alert(1)</script>",
		"",
		null,
	])("the accent %p falls back to the default", (accent) => {
		expect(safeAccent(accent)).toBe(SITE_DEFAULT_ACCENT);
		const css = siteCss(accent);
		expect(css).toContain(`--accent:${SITE_DEFAULT_ACCENT}`);
		expect(css).not.toContain("evil.example");
		expect(css).not.toContain("<");
	});

	test("the stylesheet loads nothing from anywhere", () => {
		const css = siteCss("#4f46e5");
		expect(css).not.toContain("url(");
		expect(css).not.toContain("@import");
		expect(css).not.toContain("http");
	});
});
