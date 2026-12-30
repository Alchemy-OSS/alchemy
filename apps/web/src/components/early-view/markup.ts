/**
 * The HTML of the early view (#130), in the classes of the page it stands in
 * for, so that nothing moves when the page takes over. It is a constant: the
 * inline script (script.ts) puts names and addresses into the elements marked
 * `data-early`, as text and never as HTML.
 */

export type EarlyPage = "dashboard" | "server";

const STATUS =
	'<span class="inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap text-[13px]" data-early="badge"><span aria-hidden="true" class="size-1.5 rounded-full" data-early="dot"></span><span data-early="status"></span></span>';

const TILE =
	'<div class="rounded-xl bg-card px-4 py-3.5"><p class="text-[13px]">&nbsp;</p><p class="mt-1.5 text-2xl">&nbsp;</p></div>';

/** A server of the list: the two-line row of `ServerRow`. */
const ROW = `<div class="relative px-3 py-3.5"><div class="flex @3xl:grid flex-wrap items-center @md:gap-x-4 gap-x-2 gap-y-1.5 @3xl:grid-cols-[minmax(0,1fr)_180px_110px_auto] @min-[60rem]:grid-cols-[minmax(0,1fr)_172px_100px_60px_96px_auto]"><div class="order-1 col-start-1 row-start-1 flex min-w-0 grow basis-3/5 items-start gap-3"><span aria-hidden="true" class="mt-2.5 size-4 shrink-0 rounded-[5px] border border-input"></span><span aria-hidden="true" class="mt-0.5 size-8 shrink-0 rounded-md bg-muted"></span><div class="min-w-0 flex-1"><span class="flex min-h-6 min-w-0 items-center"><a class="max-w-[calc(100%-2rem)] truncate font-medium text-sm after:absolute after:inset-0" data-early="name"></a></span><p class="truncate text-[13px] text-muted-foreground" data-early="about"></p></div></div><div class="order-3 @3xl:col-start-2 @3xl:row-start-1 flex min-h-6 min-w-0 grow basis-2/5 items-center @3xl:pl-0 @md:pl-18"><code class="truncate font-sans text-[13px] tabular-nums" data-early="address"></code></div><div class="order-2 @3xl:col-start-3 @3xl:row-start-1">${STATUS}</div><span aria-hidden="true" class="order-4 @3xl:col-start-4 @min-[60rem]:col-start-6 @3xl:row-start-1 h-8 @3xl:min-w-44"></span></div></div>`;

const DASHBOARD = `<div class="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6"><h1 class="font-semibold text-2xl tracking-tight">Servers</h1><p class="mt-1 text-sm">&nbsp;</p><div aria-hidden="true"><div class="mt-8 grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">${TILE.repeat(4)}</div><p class="mt-10 mb-4 font-medium text-[15px]">&nbsp;</p><div class="h-9 rounded-md bg-card"></div><div class="mt-2 h-8"></div></div><div class="@container mt-6"><div class="@3xl:block hidden h-[26px]"></div><div class="overflow-hidden rounded-xl bg-card" data-early="rows"></div></div><template>${ROW}</template></div>`;

const COPY_ICON =
	'<svg aria-hidden="true" class="size-3.5 shrink-0 text-muted-foreground" data-early="copy" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" viewBox="0 0 24 24"><rect height="14" rx="2" ry="2" width="14" x="8" y="8"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';
const COPIED_ICON =
	'<svg aria-hidden="true" class="hidden size-3.5 shrink-0" data-early="copied" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>';

/** The panel's header, and the console's lines on the console tab. */
const SERVER = `<div class="mx-auto w-full max-w-6xl space-y-4 px-4 pt-5 pb-6 sm:px-6"><div class="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"><div class="flex min-w-0 items-center gap-3"><span aria-hidden="true" class="size-10 shrink-0 rounded-md bg-muted"></span><div class="min-w-0"><div class="flex flex-wrap items-center gap-x-2.5"><h1 class="truncate font-semibold text-xl tracking-tight" data-early="name"></h1>${STATUS}</div><p class="truncate text-[13px] text-muted-foreground" data-early="about"></p></div></div><div class="flex min-w-0 lg:justify-end"><button class="inline-flex h-8 min-w-0 max-w-full items-center gap-2 rounded-md bg-foreground/[0.05] px-2.5 text-[13px] tabular-nums outline-none transition-colors hover:bg-foreground/[0.08] focus-visible:ring-2 focus-visible:ring-ring" data-early="chip" title="Copy address" type="button"><span class="truncate" data-early="address"></span>${COPY_ICON}${COPIED_ICON}</button></div></div><div aria-hidden="true" class="hidden h-11 w-full rounded-md bg-muted md:block"></div><ol aria-label="Server console output" class="h-[55vh] min-h-72 w-full overflow-auto rounded-xl bg-black py-2 font-mono text-[13px] text-neutral-200 leading-relaxed sm:py-3" data-early="lines" hidden role="log"></ol></div>`;

export const EARLY_MARKUP: Record<EarlyPage, string> = {
	dashboard: DASHBOARD,
	server: SERVER,
};
