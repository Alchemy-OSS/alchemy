import { SITE_DEFAULT_ACCENT, SiteAccentSchema } from "@alchemy/shared/sites";

/**
 * The one built-in theme of community sites. Light and dark follow the
 * visitor's system setting, there is one accent colour per site, system
 * fonts only, and no request to any other host. Cards are tinted, without
 * outlines.
 */

/** Path of the stylesheet on every site. */
export const SITE_CSS_PATH = "/_alchemy/site.css";

/** The accent colour to use: the stored one when it is a valid `#rrggbb`, else the default. */
export function safeAccent(accent: string | null | undefined): string {
	const parsed = SiteAccentSchema.safeParse(accent ?? "");
	return parsed.success ? parsed.data : SITE_DEFAULT_ACCENT;
}

const BASE_CSS = `
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.65 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
a{color:var(--accent);text-underline-offset:3px}
a:hover{text-decoration-thickness:2px}
.top,main,.foot{max-width:46rem;margin:0 auto;padding:0 1.25rem}
.top{display:flex;flex-wrap:wrap;align-items:baseline;gap:.5rem 1.5rem;padding-top:1.75rem;padding-bottom:1rem}
.brand{font-weight:700;font-size:1.15rem;color:var(--fg);text-decoration:none}
.tagline{flex-basis:100%;margin:0;color:var(--muted);font-size:.95rem}
nav{display:flex;flex-wrap:wrap;gap:.25rem 1rem}
nav a{color:var(--muted);text-decoration:none}
nav a:hover,nav a[aria-current="page"]{color:var(--fg)}
nav a[aria-current="page"]{font-weight:600}
main{padding-top:1rem;padding-bottom:3rem}
h1,h2,h3,h4{line-height:1.25;margin:2rem 0 .75rem}
h1{font-size:2rem;margin-top:.5rem}
h2{font-size:1.45rem}
h3{font-size:1.15rem}
p,ul,ol,pre,table,blockquote{margin:0 0 1rem}
img{max-width:100%;height:auto;border-radius:.5rem}
code{font:.9em ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--tint);padding:.1em .35em;border-radius:.3rem}
pre{background:var(--tint);padding:1rem;border-radius:.6rem;overflow-x:auto}
pre code{background:none;padding:0}
blockquote{padding:.1rem 1rem;color:var(--muted);background:var(--tint);border-radius:.6rem}
blockquote p{margin:.75rem 0}
hr{border:0;height:1px;background:var(--tint-strong);margin:2rem 0}
table{border-collapse:collapse;display:block;overflow-x:auto}
th,td{padding:.45rem .8rem;text-align:left}
thead th{background:var(--tint)}
tbody tr:nth-child(even){background:var(--tint)}
li.task-list-item{list-style:none;margin-left:-1.3rem}
li.task-list-item input{margin-right:.5rem}
.card,.callout{background:var(--tint);border-radius:.75rem;padding:1rem 1.15rem;margin:0 0 1rem}
.card>:last-child,.callout>:last-child{margin-bottom:0}
.card h3{margin:0 0 .5rem}
.callout-info{background:var(--accent-tint)}
.callout-warning{background:var(--warn-tint)}
.callout-success{background:var(--ok-tint)}
.steps ol{list-style:none;counter-reset:step;padding:0}
.steps ol>li{counter-increment:step;position:relative;padding:0 0 1rem 2.75rem}
.steps ol>li::before{content:counter(step);position:absolute;left:0;top:.05rem;width:1.9rem;height:1.9rem;border-radius:50%;background:var(--accent);color:#fff;font-weight:600;font-size:.9rem;display:flex;align-items:center;justify-content:center}
.status{display:flex;align-items:center;gap:.85rem}
.status div{display:flex;flex-direction:column}
.status span{color:var(--muted);font-size:.92rem}
.status .dot{width:.8rem;height:.8rem;border-radius:50%;background:var(--muted);flex:none}
.status-online .dot{background:#16a34a}
.status-starting .dot{background:#d97706}
.files ul{list-style:none;margin:0;padding:0}
.files li{display:flex;justify-content:space-between;gap:1rem;padding:.35rem 0}
.files span{color:var(--muted);white-space:nowrap}
.foot{display:flex;flex-wrap:wrap;gap:.5rem 1.5rem;justify-content:space-between;padding-top:1.25rem;padding-bottom:2rem;color:var(--muted);font-size:.85rem}
.foot a{color:var(--muted)}
.notice{max-width:32rem;margin:18vh auto 0;padding:0 1.25rem;text-align:center}
@media (prefers-color-scheme:dark){:root{--bg:#0d0f12;--fg:#e8eaed;--muted:#9aa1ab;--tint:#181b20;--tint-strong:#262a31;--accent-tint:color-mix(in srgb,var(--accent) 20%,#0d0f12);--warn-tint:#33270f;--ok-tint:#10291a}a{color:color-mix(in srgb,var(--accent) 65%,#fff)}}
`;

/** The stylesheet of a site. `accent` is checked again here, so nothing but a hex colour can reach the CSS. */
export function siteCss(accent: string | null | undefined): string {
	return `:root{color-scheme:light dark;--accent:${safeAccent(accent)};--bg:#fff;--fg:#14161a;--muted:#5d6570;--tint:#f3f4f6;--tint-strong:#e3e5e9;--accent-tint:color-mix(in srgb,var(--accent) 10%,#fff);--warn-tint:#fdf3d7;--ok-tint:#e2f5e8}${BASE_CSS}`;
}
