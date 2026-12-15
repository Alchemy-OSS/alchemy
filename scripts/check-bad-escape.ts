/**
 * Gate step: the BUILT web app answers a URL with a malformed percent escape
 * with the normal 404 not-found screen, never a bare 500 "Internal Server
 * Error". Run after `bun run build` in apps/web:
 *
 *   NEXT_PUBLIC_SERVER_URL=https://api.example.com bun scripts/check-bad-escape.ts
 *
 * Starts `next start` on a free port, requests each path, prints one line per
 * path (status, content type, whether the not-found heading is in the body)
 * and exits 1 on any miss.
 */
import { spawn } from "node:child_process";
import { join } from "node:path";

const WEB_DIR = join(import.meta.dir, "..", "apps", "web");
const PORT = Number(process.env.BAD_ESCAPE_PORT ?? 3917);
const BASE = `http://127.0.0.1:${PORT}`;
const NOT_FOUND_TEXT = "This page doesn't exist";
// Raw paths, sent as written. Text in the HTML may escape the apostrophe.
const BAD_PATHS = [
	"/invite/%E0",
	"/%E0",
	"/games/%E0",
	"/%",
	"/dashboard/%zz",
	"/invite/%E0?x=1",
];
const GOOD_PATH = "/invite/abc";

const server = spawn("bun", ["x", "next", "start", "--port", String(PORT)], {
	cwd: WEB_DIR,
	env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
	stdio: ["ignore", "inherit", "inherit"],
});

async function waitUp(): Promise<void> {
	const deadline = Date.now() + 90_000;
	while (Date.now() < deadline) {
		try {
			// biome-ignore lint/performance/noAwaitInLoops: polling until the server answers
			await fetch(`${BASE}${GOOD_PATH}`);
			return;
		} catch {
			// biome-ignore lint/performance/noAwaitInLoops: retry delay
			await new Promise((r) => setTimeout(r, 500));
		}
	}
	throw new Error("next start did not come up in 90s");
}

let failed = 0;
try {
	await waitUp();
	for (const path of BAD_PATHS) {
		// biome-ignore lint/performance/noAwaitInLoops: one path at a time keeps the output in order
		const res = await fetch(`${BASE}${path}`, { redirect: "manual" });
		// biome-ignore lint/performance/noAwaitInLoops: one path at a time
		const body = await res.text();
		const shown =
			body.includes(NOT_FOUND_TEXT) ||
			body.includes(NOT_FOUND_TEXT.replaceAll("'", "&#x27;")) ||
			body.includes(NOT_FOUND_TEXT.replaceAll("'", "&#39;"));
		const ok = res.status === 404 && shown;
		console.log(
			`BADPATH ${ok ? "OK" : "MISS"} ${path} status=${res.status} type=${res.headers.get("content-type")} bytes=${body.length} notFoundScreen=${shown}`
		);
		if (!ok) {
			failed += 1;
		}
	}
	const good = await fetch(`${BASE}${GOOD_PATH}`);
	console.log(`GOODPATH ${GOOD_PATH} status=${good.status}`);
	if (good.status >= 500) {
		failed += 1;
	}
} catch (err) {
	console.log(`BADPATH error: ${String(err)}`);
	failed += 1;
} finally {
	server.kill();
}
console.log(failed === 0 ? "BADESCAPE_OK" : `BADESCAPE_FAIL ${failed}`);
process.exit(failed === 0 ? 0 : 1);
