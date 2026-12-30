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

/** Loads of every page on every device; the table shows the median. */
const RUNS = Number(process.env.SPEED_RUNS || 5);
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

const VIEW_MS = 2500;
const TAP_MS = 200;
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
const DASHBOARD_SHIFT = "Dashboard, layout shift";
const SERVER_SHIFT = "Server page, layout shift";
const DASHBOARD_JS = "Dashboard, scripts";
const SERVER_JS = "Server page, scripts";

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
	{ format: asShift, limit: 0.1, name: DASHBOARD_SHIFT },
	{ format: asShift, limit: 0.1, name: SERVER_SHIFT },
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
		await use(page);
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
			needs: [{ selector: ".xterm-rows, [role='log']", text: "Done (" }],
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

	/** A new visit to `url`; returns the page's files and layout shift. */
	const visit = async (
		page: Page,
		device: Device,
		run: number,
		target: { full: string; measure: string; url: string; view: string }
	) => {
		const start = Date.now();
		await page.goto(target.url, { waitUntil: "commit" });
		const time = await timeToView(page, target.view, start);
		const fullTime = await timeToView(page, `${target.view}-full`, start);
		await waitForQuiet(page);
		const details = await loadDetails(page, start);
		add(target.measure, device, time);
		add(target.full, device, fullTime);
		await writeFile(
			`${REPORTS}/${device.name}-${target.view}-${run + 1}.json`,
			JSON.stringify(
				{
					fullTime: Math.round(fullTime),
					time: Math.round(time),
					...details,
				},
				null,
				"\t"
			)
		);
		return details;
	};

	const measureRun = async (device: Device, run: number): Promise<void> => {
		await withPage(browser, device, storageState, views, async (page) => {
			const details = await visit(page, device, run, {
				full: FULL_DASHBOARD,
				measure: DASHBOARD,
				url: `${WEB_URL}/dashboard`,
				view: "dashboard",
			});
			add(DASHBOARD_SHIFT, device, details.shift);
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
				url: serverUrl,
				view: "server",
			});
			add(SERVER_SHIFT, device, details.shift);
			add(SERVER_JS, device, details.scriptKb);
		});
		await withPage(browser, device, storageState, views, async (page) => {
			await visit(page, device, run, {
				full: FULL_CONSOLE,
				measure: CONSOLE,
				url: `${serverUrl}/console`,
				view: "console",
			});
		});
	};

	for (const device of DEVICES) {
		for (let run = 0; run < RUNS; run += 1) {
			// Loads side by side would slow each other down.
			await test.step(`${device.name}, load ${run + 1}`, () =>
				measureRun(device, run));
		}
	}

	const report = [
		`Signed-in pages of this commit on a test stack in the runner, ${RUNS} loads each. Times count from the moment the address is opened or the click happens. Phone: slow 4G (180 KB/s, 562 ms) and a 4 times slower processor. Desktop: 10 Mbit/s, 40 ms. The API answers from the same computer, so its own distance is not in the numbers. A median over the target is bold.`,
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
