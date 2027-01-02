import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const TIMEOUT_MS = 60_000;
/** cloudflared names its own API when it fails; that is not the tunnel. */
const TUNNEL_URL = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/;
const CONNECTED = "Registered tunnel connection";

/**
 * Opens a Cloudflare quick tunnel (no account) to a local port and answers
 * its public address. It ends with this process.
 */
export function openTunnel(port: number): Promise<string> {
	const child = spawn(
		"cloudflared",
		[
			"tunnel",
			"--no-autoupdate",
			"--protocol",
			"http2",
			"--url",
			`http://127.0.0.1:${port}`,
		],
		{ stdio: ["ignore", "ignore", "pipe"] }
	);
	process.on("exit", () => child.kill());
	return new Promise((resolve, reject) => {
		let last = "no output";
		let url: string | undefined;
		const fail = (why: string) =>
			reject(new Error(`cloudflared ${why}; its last line: ${last}`));
		const timer = setTimeout(() => fail("did not connect"), TIMEOUT_MS);
		child.once("error", (error) => fail(`did not start (${error.message})`));
		child.once("exit", (code) => fail(`ended (code ${code})`));
		// Read to the end: a full pipe would stop cloudflared.
		createInterface({ input: child.stderr }).on("line", (line) => {
			last = line;
			url ??= TUNNEL_URL.exec(line)?.[0];
			if (url && line.includes(CONNECTED)) {
				clearTimeout(timer);
				resolve(url);
			}
		});
	});
}
