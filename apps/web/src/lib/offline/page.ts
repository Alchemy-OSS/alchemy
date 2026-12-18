/**
 * The offline page (#79): a single self-contained HTML document the offline
 * worker (public/sw.js) shows when a page load fails for want of a network.
 * Everything it needs is inline (styles, script, the mark), apart from the
 * font the worker keeps next to it, so it renders with no connection at all.
 *
 * It wears the site's tokens (packages/ui/src/styles/tokens.css) in light and
 * dark, follows the theme picked on the site (next-themes' "theme" key), and
 * reloads itself once the connection is back.
 */

import { OFFLINE_FONT_PATH } from "./protocol";

export interface OfflinePageOptions {
	/** The built-in mark (path and view box); omitted for a brand logo. */
	mark?: { path: string; viewBox: string };
	/** The brand's name, shown in the copy. */
	name: string;
	/** The brand's primary colour, when it overrides the default. */
	primaryColor?: string;
	/** The brand's short name, for the tab title. */
	shortName: string;
}

export const OFFLINE_COPY = {
	checking: "Checking your connection…",
	heading: "You're offline",
	retry: "Retry",
	stillOffline: "Still no connection. This page reloads once you're back.",
	waiting: "This page reloads once you're back online.",
} as const;

/** The body text: the connection dropped, the servers did not. */
export function offlineBody(name: string): string {
	return `Your connection to ${name} dropped. Your servers keep running: they don't depend on this page.`;
}

function escapeHtml(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

const SAFE_CSS_COLOR = /^[#\w\s.,%()/-]+$/;

/** A CSS colour from the brand env, kept from breaking out of the rule. */
function safeCssColor(value: string | undefined): string | null {
	return value && SAFE_CSS_COLOR.test(value) ? value : null;
}

const LIGHT =
	"--background:oklch(1 0 0);--foreground:oklch(0.145 0 0);--primary:oklch(0.145 0 0);--primary-foreground:oklch(0.985 0 0);--muted-foreground:oklch(0.5 0 0);--ring:oklch(0.35 0 0);color-scheme:light";

const DARK =
	"--background:oklch(0 0 0);--foreground:oklch(0.948 0 0);--primary:oklch(0.948 0 0);--primary-foreground:oklch(0 0 0);--muted-foreground:oklch(0.715 0 0);--ring:oklch(1 0 0 / 70%);color-scheme:dark";

function styles(primaryColor: string | null): string {
	// Like brandThemeStyle on the site: one primary for light and dark.
	const brand = primaryColor ? `:root{--brand-primary:${primaryColor}}` : "";
	return `@font-face{font-family:"Geist Offline";src:url(${OFFLINE_FONT_PATH}) format("woff2");font-weight:100 900;font-display:swap}
:root{${LIGHT}}
@media (prefers-color-scheme:dark){:root:not(.light){${DARK}}}
:root.dark{${DARK}}
${brand}
*{box-sizing:border-box;margin:0}
html,body{height:100%}
body{display:flex;align-items:center;justify-content:center;padding:6rem max(1rem,env(safe-area-inset-right)) 6rem max(1rem,env(safe-area-inset-left));background:var(--background);color:var(--foreground);font-family:"Geist Offline",ui-sans-serif,system-ui,sans-serif;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;font-feature-settings:"rlig" 1,"calt" 1}
main{display:flex;flex-direction:column;align-items:center;gap:1rem;width:100%;max-width:36rem;text-align:center}
svg{width:2.5rem;height:2.5rem;color:var(--muted-foreground)}
h1{font-size:1.875rem;line-height:2.25rem;font-weight:600;letter-spacing:-0.04em;text-wrap:balance}
p{color:var(--muted-foreground);line-height:1.5rem;text-wrap:pretty}
#status{font-size:0.875rem;line-height:1.25rem;min-height:1.25rem}
button{margin-top:1rem;display:inline-flex;align-items:center;justify-content:center;height:2.25rem;padding:0 0.875rem;border:1px solid transparent;border-radius:14px;background:var(--brand-primary,var(--primary));color:var(--primary-foreground);font:inherit;font-size:0.875rem;font-weight:500;cursor:pointer;transition:opacity .15s}
button:hover{opacity:.9}
button:active{transform:translateY(1px)}
button:focus-visible{outline:none;box-shadow:0 0 0 2px var(--background),0 0 0 4px var(--ring)}
button:disabled{opacity:.5;pointer-events:none}`;
}

// Runs before first paint: the theme picked on the site, else the system's.
const THEME_SCRIPT = `try{var t=localStorage.getItem("theme");var d=t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.add(d?"dark":"light")}catch(e){}`;

function retryScript(): string {
	const copy = JSON.stringify({
		checking: OFFLINE_COPY.checking,
		stillOffline: OFFLINE_COPY.stillOffline,
	});
	// Any HTTP answer means the network is back; only a failed fetch keeps
	// the page up, so a flaky reconnect does not flash the browser's error.
	return `(function(){var c=${copy};var b=document.getElementById("retry");var s=document.getElementById("status");var busy=false;
function check(manual){if(busy)return;busy=true;b.disabled=true;if(manual)s.textContent=c.checking;
fetch(location.href,{method:"HEAD",cache:"no-store"}).then(function(){location.reload()},function(){busy=false;b.disabled=false;if(manual)s.textContent=c.stillOffline})}
b.addEventListener("click",function(){check(true)});
addEventListener("online",function(){check(false)});
document.addEventListener("visibilitychange",function(){if(document.visibilityState==="visible"&&navigator.onLine)check(false)});
})();`;
}

/** The offline page as a complete HTML document. */
export function offlinePageHtml(options: OfflinePageOptions): string {
	const title = escapeHtml(`Offline · ${options.shortName}`);
	const mark = options.mark
		? `<svg aria-hidden="true" viewBox="${escapeHtml(options.mark.viewBox)}" xmlns="http://www.w3.org/2000/svg"><path d="${escapeHtml(options.mark.path)}" fill="currentColor" fill-rule="evenodd"/></svg>`
		: "";
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#000000" media="(prefers-color-scheme: dark)">
<title>${title}</title>
<script>${THEME_SCRIPT}</script>
<style>${styles(safeCssColor(options.primaryColor))}</style>
</head>
<body>
<main>
${mark}
<h1>${escapeHtml(OFFLINE_COPY.heading)}</h1>
<p>${escapeHtml(offlineBody(options.name))}</p>
<button id="retry" type="button">${OFFLINE_COPY.retry}</button>
<p id="status" role="status">${escapeHtml(OFFLINE_COPY.waiting)}</p>
</main>
<script>${retryScript()}</script>
</body>
</html>
`;
}
