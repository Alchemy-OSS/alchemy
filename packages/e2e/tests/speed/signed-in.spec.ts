import { appendFile, mkdir, writeFile } from "node:fs/promises";

import type { Browser, BrowserContextOptions, Page } from "@playwright/test";

import { test } from "../../src/fixtures";
import { openPanelSection } from "../../src/lib/flow-nav";
import { PHONE } from "../../src/lib/phone";
import {
	asShift,
	inKb,
	inMs,
	inSeconds,
	median,
	type SpeedMeasure,
	type SpeedResults,
	speedTable,
} from "../../src/lib/speed-report";
import {
	loadDetails,
	SHORTEST_DELAY_MS,
	type SpeedView,
	takeDelays,
	timeToView,
	waitForQuiet,
	watchSpeed,
} from "../../src/lib/speed-watch";
import { WEB_URL } from "../../src/stack/config";

/** Loads of every page on every device; the table shows median and worst. */
const RUNS = Number(process.env.SPEED_RUNS || 5);
/** More loads for the layout shift alone: only some loads jump (#130). */
const AGAIN_RUNS = Number(process.env.SPEED_AGAIN_RUNS || 15);
const REPORTS = "test-results/speed-reports";
const COMMAND = "say hello";
/** As a quick person types: the page has time to paint between two keys. */
const KEY_EVERY_MS = 150;

interface Device {
	/** How many times slower the processor is. */
	cpu: number;
	isMobile: boolean;
	name: string;
	/** Bytes a second and ms, as Chrome's developer tools take them. */
	network: { download: number; latency: number; upload: number };
	options: BrowserContextOptions;
}

const DEVICES: Device[] = [
	{
		// The same phone and slow 4G as scripts/measure-speed.mjs.
		cpu: 4,
		isMobile: true,
		name: "Phone",
		network: { download: 180_000, latency: 562.5, upload: 84_375 },
		options: PHONE,
	},
	{
		// Cable at home: 10 Mbit/s and 40 ms, as Lighthouse's desktop profile.
		cpu: 1,
		isMobile: false,
		name: "Desktop",
		network: { download: 1_250_000, latency: 40, upload: 1_250_000 },
		options: { viewport: { height: 900, width: 1440 } },
	},
];

/** The runner's own network: -1 is no limit. */
const UNLIMITED: Device["network"] = { download: -1, latency: 0, upload: -1 };

const VIEW_MS = 2500;
const TAP_MS = 200;
const MOST_SHIFT = 0.1;
const DASHBOARD = "Dashboard, new visit: the server is on screen";
const SERVER = "Server page, new visit: name and address";
const CONSOLE = "Console, new visit: first line";
/** The same, without the early view that the page's HTML draws (#130). */
const FULL_DASHBOARD = "Dashboard, new visit: the full page is ready";
const FULL_SERVER = "Server page, new visit: the full page is ready";
const FULL_CONSOLE = "Console, new visit: the full page is ready";
const TO_SERVER = "Dashboard, click the server: name and address";
const TO_CONSOLE = "Server page, open the console: first line";
const TAP = "Slowest click on the way there, until the next paint";
const TYPING = "Console, a key until the next paint (middle key)";
const TYPING_SLOWEST = "Console, a key until the next paint (slowest key)";
const DASHBOARD_SHIFT = "Dashboard, new visit: layout shift";
const SERVER_SHIFT = "Server page, new visit: layout shift";
const CONSOLE_SHIFT = "Console, new visit: layout shift";
const DASHBOARD_AGAIN = "Dashboard, opened again: layout shift";
const SERVER_AGAIN = "Server page, opened again: layout shift";
const CONSOLE_AGAIN = "Console, opened again: layout shift";
const SHIFTS = [
	DASHBOARD_SHIFT,
	SERVER_SHIFT,
	CONSOLE_SHIFT,
	DASHBOARD_AGAIN,
	SERVER_AGAIN,
	CONSOLE_AGAIN,
];
const DASHBOARD_JS = "Dashboard, scripts";
const SERVER_JS = "Server page, scripts";

function shiftMeasure(name: string): SpeedMeasure {
	return { everyLoad: true, format: asShift, limit: MOST_SHIFT, name };
}

const MEASURES: SpeedMeasure[] = [
	{ format: inSeconds, limit: VIEW_MS, name: DASHBOARD },
	{ format: inSeconds, limit: VIEW_MS, name: SERVER },
	{ format: inSeconds, limit: VIEW_MS, name: CONSOLE },
	{ format: inSeconds, name: FULL_DASHBOARD },
	{ format: inSeconds, name: FULL_SERVER },
	{ format: inSeconds, name: FULL_CONSOLE },
	{ format: inSeconds, limit: VIEW_MS, name: TO_SERVER },
	{ format: inSeconds, limit: VIEW_MS, name: TO_CONSOLE },
	{ format: inMs, limit: TAP_MS, name: TAP },
	{ format: inMs, limit: TAP_MS, name: TYPING },
	{ format: inMs, limit: TAP_MS, name: TYPING_SLOWEST },
	...SHIFTS.map(shiftMeasure),
	{ format: inKb, name: DASHBOARD_JS },
	{ format: inKb, name: SERVER_JS },
];

/** `view` in the page itself, not in the early view over it. */
function fullView(view: SpeedView): SpeedView {
	return {
		...view,
		name: `${view.name}-full`,
		needs: view.needs.map(({ selector, text }) => ({
			selector: `:is(${selector}):not(#early-view *)`,
			text,
		})),
	};
}

/** What was on screen when a step failed: this run records no trace. */
async function saveFailure(page: Page, refused: string[]): Promise<void> {
	const name = `${REPORTS}/failed-${Date.now()}`;
	const shown = await page.locator("body").innerText();
	const lines = [page.url(), ...refused, "", shown];
	await writeFile(`${name}.txt`, lines.join("\n"));
	await page.screenshot({ path: `${name}.png` });
}

/** Opens a page as a returning, signed-in visitor with an empty cache. */
async function withPage(
	browser: Browser,
	device: Device,
	storageState: BrowserContextOptions["storageState"],
	views: SpeedView[],
	use: (page: Page) => Promise<void>
): Promise<void> {
	const context = await browser.newContext({ ...device.options, storageState });
	try {
		const page = await context.newPage();
		const cdp = await context.newCDPSession(page);
		await cdp.send("Network.enable");
		await cdp.send("Network.emulateNetworkConditions", {
			downloadThroughput: device.network.download,
			latency: device.network.latency,
			offline: false,
			uploadThroughput: device.network.upload,
		});
		await cdp.send("Emulation.setCPUThrottlingRate", { rate: device.cpu });
		await watchSpeed(page, [...views, ...views.map(fullView)]);
		const refused: string[] = [];
		page.on("response", (response) => {
			if (response.status() >= 400) {
				refused.push(`${response.status()} ${response.url()}`);
			}
		});
		try {
			await use(page);
		} catch (error) {
			await saveFailure(page, refused).catch(() => undefined);
			throw error;
		}
	} finally {
		await context.close();
	}
}

/** Types a command, without sending it; returns the delay of every key. */
async function typeCommand(page: Page): Promise<number[]> {
	const input = page.getByLabel("Console command");
	await input.click();
	await takeDelays(page);
	await input.pressSequentially(COMMAND, { delay: KEY_EVERY_MS });
	const delays = await takeDelays(page);
	const short = Math.max(0, COMMAND.length - delays.length);
	return [...delays, ...Array.from({ length: short }, () => SHORTEST_DELAY_MS)];
}

test("speed of the signed-in pages", async ({
	browser,
	context,
	server,
	serverUrl,
}) => {
	const results: SpeedResults = {};
	const add = (name: string, device: Device, value: number): void => {
		const byDevice = results[name] ?? {};
		byDevice[device.name] = [...(byDevice[device.name] ?? []), value];
		results[name] = byDevice;
	};
	const serverPath = new URL(serverUrl).pathname;
	const views: SpeedView[] = [
		{
			name: "dashboard",
			needs: [{ selector: "main a", text: server.name }],
			path: "/dashboard",
		},
		{
			name: "server",
			needs: [
				{ selector: "h1", text: server.name },
				{ selector: "button[aria-label^='Copy address']" },
			],
			path: serverPath,
		},
		{
			name: "console",
			// Any line of the game: its start line scrolls away in a long run.
			needs: [{ selector: ".xterm-rows, [role='log']", text: "INFO]" }],
			path: `${serverPath}/console`,
		},
	];
	const { cookies } = await context.storageState();
	const storageState = {
		cookies,
		origins: [
			{
				localStorage: [{ name: "alchemy:signed-in", value: "1" }],
				origin: WEB_URL,
			},
		],
	};
	await mkdir(REPORTS, { recursive: true });

	const save = (name: string, details: object): Promise<void> =>
		writeFile(`${REPORTS}/${name}.json`, JSON.stringify(details, null, "\t"));

	/** A new visit to `url`; returns the page's files and layout shift. */
	const visit = async (
		page: Page,
		device: Device,
		run: number,
		target: {
			full: string;
			measure: string;
			shift: string;
			url: string;
			view: string;
		}
	) => {
		const start = Date.now();
		await page.goto(target.url, { waitUntil: "commit" });
		const time = await timeToView(page, target.view, start);
		const fullTime = await timeToView(page, `${target.view}-full`, start);
		await waitForQuiet(page);
		const details = await loadDetails(page, start);
		add(target.measure, device, time);
		add(target.full, device, fullTime);
		add(target.shift, device, details.shift);
		await save(`${device.name}-${target.view}-${run + 1}`, {
			fullTime: Math.round(fullTime),
			time: Math.round(time),
			...details,
		});
		return details;
	};

	const measureRun = async (device: Device, run: number): Promise<void> => {
		await withPage(browser, device, storageState, views, async (page) => {
			const details = await visit(page, device, run, {
				full: FULL_DASHBOARD,
				measure: DASHBOARD,
				shift: DASHBOARD_SHIFT,
				url: `${WEB_URL}/dashboard`,
				view: "dashboard",
			});
			add(DASHBOARD_JS, device, details.scriptKb);
			await takeDelays(page);
			await page
				.getByRole("main")
				.getByRole("link", { name: server.name })
				.first()
				.click();
			add(TO_SERVER, device, await timeToView(page, "server"));
			await waitForQuiet(page);
			await openPanelSection(
				page,
				{ label: "Console", path: "/console" },
				device.isMobile
			);
			add(TO_CONSOLE, device, await timeToView(page, "console"));
			await waitForQuiet(page);
			add(
				TAP,
				device,
				Math.max(SHORTEST_DELAY_MS, ...(await takeDelays(page)))
			);
			const keys = await typeCommand(page);
			add(TYPING, device, median(keys));
			add(TYPING_SLOWEST, device, Math.max(...keys));
		});
		await withPage(browser, device, storageState, views, async (page) => {
			const details = await visit(page, device, run, {
				full: FULL_SERVER,
				measure: SERVER,
				shift: SERVER_SHIFT,
				url: serverUrl,
				view: "server",
			});
			add(SERVER_JS, device, details.scriptKb);
		});
		await withPage(browser, device, storageState, views, async (page) => {
			await visit(page, device, run, {
				full: FULL_CONSOLE,
				measure: CONSOLE,
				shift: CONSOLE_SHIFT,
				url: `${serverUrl}/console`,
				view: "console",
			});
		});
	};

	/**
	 * The layout shift of the same pages, opened again and again as somebody
	 * at home does: the scripts are in the cache, nothing slows them down.
	 */
	const measureAgain = async (device: Device): Promise<void> => {
		const quick: Device = { ...device, cpu: 1, network: UNLIMITED };
		const pages = [
			{
				shift: DASHBOARD_AGAIN,
				url: `${WEB_URL}/dashboard`,
				view: "dashboard",
			},
			{ shift: SERVER_AGAIN, url: serverUrl, view: "server" },
			{ shift: CONSOLE_AGAIN, url: `${serverUrl}/console`, view: "console" },
		];
		await withPage(browser, quick, storageState, views, async (page) => {
			// Round 0 fills the cache and is not counted.
			for (let run = 0; run <= AGAIN_RUNS; run += 1) {
				for (const { shift, url, view } of pages) {
					const start = Date.now();
					await page.goto(url, { waitUntil: "commit" });
					await timeToView(page, `${view}-full`, start);
					await waitForQuiet(page);
					if (run > 0) {
						const details = await loadDetails(page, start);
						add(shift, device, details.shift);
						await save(`${device.name}-${view}-again-${run}`, details);
					}
				}
			}
		});
	};

	for (const device of DEVICES) {
		for (let run = 0; run < RUNS; run += 1) {
			// Loads side by side would slow each other down.
			await test.step(`${device.name}, load ${run + 1}`, () =>
				measureRun(device, run));
		}
		await test.step(`${device.name}, opened again`, () => measureAgain(device));
	}

	const report = [
		`Signed-in pages of this commit on a test stack in the runner, ${RUNS} loads each. Times count from the moment the address is opened or the click happens. Phone: slow 4G (180 KB/s, 562 ms) and a 4 times slower processor. Desktop: 10 Mbit/s, 40 ms. The API answers from the same computer, so its own distance is not in the numbers. "Opened again" is ${AGAIN_RUNS} more loads with the scripts in the cache and nothing slowed down. A median over the target is bold; a layout shift is also bold when only the worst load is over it, with how many were.`,
		speedTable(
			MEASURES,
			DEVICES.map((device) => device.name),
			results
		),
		"",
	].join("\n\n");
	process.stdout.write(`\n${report}\n`);
	await writeFile(`${REPORTS}/report.md`, report);
	if (process.env.GITHUB_STEP_SUMMARY) {
		await appendFile(process.env.GITHUB_STEP_SUMMARY, report);
	}
});
