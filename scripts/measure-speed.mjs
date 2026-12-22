/**
 * Measures the live site the way a mid-range phone sees it and prints a
 * Markdown report (#56). Runs in .github/workflows/speed.yml, which installs
 * lighthouse and puppeteer-core next to this file.
 *
 * Signed out and read-only: a few page loads and a few GET requests.
 *
 * SPEED_SITE, SPEED_API: other hosts. SPEED_PATHS: pages, separated by spaces.
 * SPEED_RUNS: loads per page (3); the report shows the median load.
 */
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";

// Not packages of this repository: the workflow installs them for the run.
const fromRun = (name) => import(name);
const { default: lighthouse } = await fromRun("lighthouse");
const { default: puppeteer } = await fromRun("puppeteer-core");

const SITE = process.env.SPEED_SITE || "https://alchemy.titan.tf";
const API = process.env.SPEED_API || "https://alchemy-api.titan.tf";
const CHROME = process.env.CHROME_PATH || "/usr/bin/google-chrome";
const RUNS = Number(process.env.SPEED_RUNS || 3);
const PATHS = (
	process.env.SPEED_PATHS || "/ /games/tf2 /pricing /login /status /deploy"
)
	.split(" ")
	.filter(Boolean);
const API_ROUTES = [
	"/health/live",
	"/health/ready",
	"/api/catalog",
	"/api/plans/availability",
	"/api/status",
	"/api/auth/get-session",
];
const API_SAMPLES = 5;
const CPU_SLOWDOWN = 4;
/**
 * Slow 4G on the runner's own network card, not in Chrome: Chrome's slow
 * network splits the speed evenly over all files, while a real one lets the
 * server send styles before scripts.
 */
const SLOW_NETWORK_ON = `
	card=$(ip route show default | awk '{print $5; exit}')
	modprobe ifb numifbs=1
	ip link add ifb0 type ifb 2>/dev/null || true
	ip link set ifb0 up
	# The runner may have an ingress queue of its own already.
	tc qdisc add dev "$card" clsact 2>/dev/null || true
	tc filter add dev "$card" ingress protocol ip prio 1 u32 match u32 0 0 \\
		action mirred egress redirect dev ifb0
	tc qdisc replace dev ifb0 root netem rate 1600kbit delay 150ms limit 2000
`;
const SLOW_NETWORK_OFF = `
	card=$(ip route show default | awk '{print $5; exit}')
	tc qdisc del dev ifb0 root
	tc filter del dev "$card" ingress prio 1
`;
/** After the network is quiet: late text still counts for the LCP. */
const SETTLE_MS = 1500;
const TAPS = 3;
const PHONE = {
	deviceScaleFactor: 1.75,
	hasTouch: true,
	height: 823,
	isMobile: true,
	width: 412,
};
const REPORTS = "reports";
const NOT_WORD = /\W+/g;

const kb = (bytes) => Math.round((bytes ?? 0) / 1024);
const seconds = (ms) => (ms / 1000).toFixed(2);
const row = (cells) => `| ${cells.join(" | ")} |`;
const out = (line = "") => process.stdout.write(`${line}\n`);

function median(values) {
	const sorted = [...values].sort((a, b) => a - b);
	return sorted[Math.floor(sorted.length / 2)];
}

function lcpElement(lhr) {
	const items = lhr.audits["largest-contentful-paint-element"]?.details?.items;
	const node = items?.[0]?.items?.[0]?.node;
	return (node?.selector ?? "unknown").split(" > ").slice(-2).join(" > ");
}

/** One Lighthouse load, reduced to the numbers of the report. */
function summarise(lhr) {
	const value = (id) => lhr.audits[id]?.numericValue ?? 0;
	const types = lhr.audits["resource-summary"]?.details?.items ?? [];
	const group = (type) => types.find((item) => item.resourceType === type);
	const size = (type) => group(type)?.transferSize ?? 0;
	return {
		cls: value("cumulative-layout-shift"),
		css: size("stylesheet"),
		fcp: value("first-contentful-paint"),
		html: size("document"),
		image: size("image"),
		js: size("script"),
		lcp: value("largest-contentful-paint"),
		lcpElement: lcpElement(lhr),
		requests: group("total")?.requestCount ?? 0,
		score: Math.round((lhr.categories.performance.score ?? 0) * 100),
		tbt: value("total-blocking-time"),
		total: size("total"),
		ttfb: value("server-response-time"),
	};
}

/** Loads a page RUNS times and keeps the load with the median LCP. */
async function measurePage(chrome, path) {
	const port = Number(new URL(chrome.wsEndpoint()).port);
	const loads = [];
	for (let run = 0; run < RUNS; run += 1) {
		// biome-ignore lint/performance/noAwaitInLoops: loads side by side would slow each other down
		const result = await lighthouse(`${SITE}${path}`, {
			logLevel: "error",
			onlyCategories: ["performance"],
			output: "json",
			port,
		});
		const name = `${path.replace(NOT_WORD, "_")}-${run + 1}.json`;
		await writeFile(`${REPORTS}/${name}`, result.report);
		loads.push(summarise(result.lhr));
	}
	const middle = median(loads.map((load) => load.lcp));
	return loads.find((load) => load.lcp === middle);
}

/** Runs a few shell lines as root and stops at the first that fails. */
const asRoot = (lines) =>
	execFileSync("sudo", ["bash", "-ec", lines], { stdio: "inherit" });

/**
 * LCP of real slow loads in ms (median). Lighthouse estimates its LCP from a
 * fast load; this one slows the network and the processor down for real. The
 * paints and files of every load are in the saved reports.
 */
async function measureSlowLoad(chrome, path) {
	const times = [];
	asRoot(SLOW_NETWORK_ON);
	for (let run = 0; run < RUNS; run += 1) {
		// biome-ignore lint/performance/noAwaitInLoops: one load at a time, each with an empty cache
		const context = await chrome.createBrowserContext();
		const page = await context.newPage();
		await page.setViewport(PHONE);
		await page.emulateCPUThrottling(CPU_SLOWDOWN);
		await page.evaluateOnNewDocument(() => {
			window.paints = [];
			new PerformanceObserver((list) => {
				for (const entry of list.getEntries()) {
					window.paints.push({
						at: Math.round(entry.startTime),
						size: entry.size,
						text: entry.element?.textContent.slice(0, 60),
					});
				}
			}).observe({ buffered: true, type: "largest-contentful-paint" });
		});
		await page.goto(`${SITE}${path}`, {
			timeout: 90_000,
			waitUntil: "networkidle2",
		});
		await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
		const load = await page.evaluate(() => ({
			files: performance.getEntriesByType("resource").map((file) => ({
				end: Math.round(file.responseEnd),
				kb: Math.round(file.transferSize / 1024),
				start: Math.round(file.startTime),
				url: file.name,
			})),
			paints: window.paints,
		}));
		const name = `${path.replace(NOT_WORD, "_")}-slow-${run + 1}.json`;
		await writeFile(`${REPORTS}/${name}`, JSON.stringify(load, null, "\t"));
		times.push(load.paints.at(-1)?.at ?? 0);
		await context.close();
	}
	asRoot(SLOW_NETWORK_OFF);
	return median(times);
}

/**
 * The delay of a tap (what INP reports): opens and closes the phone bar's
 * "More" sheet on a slowed-down processor and reads the browser's own event
 * timing. Returns the slowest tap in ms, or null when there is no bar.
 */
async function measureTap(chrome, path) {
	const page = await chrome.newPage();
	try {
		await page.setViewport(PHONE);
		await page.emulateCPUThrottling(CPU_SLOWDOWN);
		await page.evaluateOnNewDocument(() => {
			window.slowestTap = 0;
			new PerformanceObserver((list) => {
				for (const entry of list.getEntries()) {
					if (entry.interactionId) {
						window.slowestTap = Math.max(window.slowestTap, entry.duration);
					}
				}
			}).observe({ buffered: true, durationThreshold: 16, type: "event" });
		});
		await page.goto(`${SITE}${path}`, { waitUntil: "networkidle2" });
		const more = "[data-mobile-bar] button[aria-haspopup=dialog]";
		if (!(await page.$(more))) {
			return null;
		}
		for (let tap = 0; tap < TAPS; tap += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: one tap after the other
			await page.tap(more);
			await new Promise((resolve) => setTimeout(resolve, 1200));
			await page.keyboard.press("Escape");
			await new Promise((resolve) => setTimeout(resolve, 1200));
		}
		return await page.evaluate(() => window.slowestTap);
	} finally {
		await page.close();
	}
}

/** Median and slowest time of a few GET requests, one after the other. */
async function measureRoute(route) {
	const times = [];
	let bytes = 0;
	let status = 0;
	// The first request also opens the connection, so it is not counted.
	for (let sample = 0; sample <= API_SAMPLES; sample += 1) {
		const start = performance.now();
		// biome-ignore lint/performance/noAwaitInLoops: one request at a time, never a burst
		const response = await fetch(`${API}${route}`);
		const body = await response.arrayBuffer();
		if (sample > 0) {
			times.push(performance.now() - start);
		}
		bytes = body.byteLength;
		({ status } = response);
	}
	return { bytes, median: median(times), slowest: Math.max(...times), status };
}

await mkdir(REPORTS, { recursive: true });
const version = await fetch(`${SITE}/version.json`).then((r) => r.text());
out(`Live version: \`${version.trim()}\`, ${new Date().toISOString()}`);
out();
out(`Phone profile (Lighthouse mobile), median of ${RUNS} loads.`);
out();
out(
	row([
		"Page",
		"Score",
		"FCP s",
		"LCP s",
		"Slow load LCP s",
		"CLS",
		"TBT ms",
		"Tap ms",
		"Server ms",
		"HTML KB",
		"JS KB",
		"CSS KB",
		"Image KB",
		"Total KB",
		"Requests",
		"LCP element",
	])
);
out(row(Array.from({ length: 16 }, () => "---")));

const browser = await puppeteer.launch({
	args: ["--no-sandbox"],
	executablePath: CHROME,
	headless: true,
});
try {
	for (const path of PATHS) {
		// biome-ignore lint/performance/noAwaitInLoops: one page at a time
		const result = await measurePage(browser, path);
		const slow = await measureSlowLoad(browser, path);
		const tap = await measureTap(browser, path);
		out(
			row([
				path,
				result.score,
				seconds(result.fcp),
				seconds(result.lcp),
				seconds(slow),
				result.cls.toFixed(3),
				Math.round(result.tbt),
				tap ?? "n/a",
				Math.round(result.ttfb),
				kb(result.html),
				kb(result.js),
				kb(result.css),
				kb(result.image),
				kb(result.total),
				result.requests,
				`\`${result.lcpElement}\``,
			])
		);
	}
} finally {
	await browser.close();
}

out();
out(`API, ${API_SAMPLES} requests each from the runner.`);
out();
out(row(["Route", "Status", "Median ms", "Slowest ms", "KB"]));
out(row(Array.from({ length: 5 }, () => "---")));
for (const route of API_ROUTES) {
	// biome-ignore lint/performance/noAwaitInLoops: one route at a time
	const timing = await measureRoute(route);
	out(
		row([
			route,
			timing.status,
			Math.round(timing.median),
			Math.round(timing.slowest),
			kb(timing.bytes),
		])
	);
}
