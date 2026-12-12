/**
 * Writes every sample email as `<name>.html`, `<name>.txt` and an
 * `index.json` (name and subject) to the folder given as the first argument,
 * for screenshots and review:
 *
 *   bun run preview ./preview-out
 *   bun run preview ./preview-out --png
 *
 * `--png` also screenshots each email at desktop (1440 px) and phone
 * (390 px) width, light and dark, as `<name>.<desktop|phone>.<scheme>.png`. It uses
 * one headless Chromium, one page at a time, and closes it at the end, so
 * it stays light on memory. `PLAYWRIGHT_CHROMIUM_PATH` points it at a
 * Chromium other than Playwright's own download.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { EMAIL_SAMPLES } from "./samples";

const args = process.argv.slice(2);
const outDir = args.find((arg) => !arg.startsWith("--"));
const withPng = args.includes("--png");
if (!outDir) {
	console.error(
		"Usage: bun src/preview/render-previews.ts <output folder> [--png]"
	);
	process.exit(1);
}
const target = resolve(outDir);
await mkdir(target, { recursive: true });

const rendered = await Promise.all(
	EMAIL_SAMPLES.map(async (sample) => {
		const email = await sample.render();
		await writeFile(join(target, `${sample.name}.html`), email.html);
		await writeFile(join(target, `${sample.name}.txt`), email.text);
		return { html: email.html, name: sample.name, subject: email.subject };
	})
);
const emails = rendered.map(({ html, name }) => ({ html, name }));
const index = rendered.map(({ name, subject }) => ({ name, subject }));
await writeFile(join(target, "index.json"), JSON.stringify(index, null, 2));
console.info(`Wrote ${index.length} emails to ${target}`);

/** Desktop and phone viewports; the file names say which. */
const WIDTHS = [
	{ label: "desktop", width: 1440 },
	{ label: "phone", width: 390 },
] as const;
const SCHEMES = ["light", "dark"] as const;
const PAGE_TIMEOUT_MS = 15_000;

async function screenshots(): Promise<void> {
	const { chromium } = await import("playwright-core");
	const browser = await chromium.launch({
		executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined,
		headless: true,
	});
	let count = 0;
	try {
		// One page at a time keeps a single Chromium light on memory.
		for (const { label, width } of WIDTHS) {
			for (const colorScheme of SCHEMES) {
				// biome-ignore lint/performance/noAwaitInLoops: one page at a time, on purpose
				const context = await browser.newContext({
					colorScheme,
					deviceScaleFactor: 1,
					viewport: { height: 800, width },
				});
				const page = await context.newPage();
				for (const email of emails) {
					// biome-ignore lint/performance/noAwaitInLoops: one shared page renders each email in turn
					await page.setContent(email.html, {
						timeout: PAGE_TIMEOUT_MS,
						waitUntil: "load",
					});
					await page
						.waitForLoadState("networkidle", { timeout: PAGE_TIMEOUT_MS })
						.catch(() => undefined);
					await page.screenshot({
						fullPage: true,
						path: join(target, `${email.name}.${label}.${colorScheme}.png`),
					});
					count += 1;
				}
				await context.close();
			}
		}
	} finally {
		await browser.close();
	}
	console.info(`Wrote ${count} screenshots to ${target}`);
}

if (withPng) {
	await screenshots();
}
