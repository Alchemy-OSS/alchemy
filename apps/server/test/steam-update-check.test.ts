import { describe, expect, test } from "bun:test";

import {
	CHECK_CACHE_MS,
	parseSteamInfVersion,
	parseUpToDateCheck,
	SteamUpdateChecker,
} from "../src/services/steam-update-check";
import {
	chatCommand,
	isRestartLine,
	noteSteamConsoleLines,
	takeRestartSignal,
} from "../src/services/steam-update-signals";

/** #93: the Steam build check, steam.inf parsing and console signals. */

const NOW = Date.parse("2026-12-19T10:00:00.000Z");

describe("parseSteamInfVersion", () => {
	test("reads PatchVersion from a TF2 or CS2 steam.inf", () => {
		const tf2 =
			"ClientVersion=1234\r\nServerVersion=1234\r\nPatchVersion=8835751\r\nProductName=tf\r\nappID=440\r\n";
		expect(parseSteamInfVersion(tf2)).toBe("8835751");
		expect(
			parseSteamInfVersion("PatchVersion=1.42.0.2\nProductName=cs2\n")
		).toBe("1.42.0.2");
	});

	test("refuses a file without a usable build", () => {
		expect(parseSteamInfVersion("ProductName=tf\n")).toBeNull();
		expect(parseSteamInfVersion("PatchVersion=abc&x=1\n")).toBeNull();
		expect(parseSteamInfVersion("")).toBeNull();
	});
});

describe("parseUpToDateCheck", () => {
	test("current and outdated answers", () => {
		expect(
			parseUpToDateCheck({
				response: {
					success: true,
					up_to_date: true,
					version_is_listable: true,
				},
			})
		).toEqual({ upToDate: true });
		expect(
			parseUpToDateCheck({
				response: {
					message: "Your server is out of date, please upgrade",
					required_version: 11_345_174,
					success: true,
					up_to_date: false,
					version_is_listable: false,
				},
			})
		).toEqual({ latestVersion: "11345174", upToDate: false });
	});

	test("Steam errors and odd shapes are no answer", () => {
		expect(
			parseUpToDateCheck({
				response: {
					error: "Couldn't get app info for the app specified.",
					success: false,
				},
			})
		).toBeNull();
		expect(parseUpToDateCheck(null)).toBeNull();
		expect(parseUpToDateCheck({ response: "x" })).toBeNull();
		expect(parseUpToDateCheck({ response: { success: true } })).toBeNull();
	});
});

function steamReply(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		headers: { "content-type": "application/json" },
		status,
	});
}

describe("SteamUpdateChecker", () => {
	test("one request per (app, build) while the answer is fresh", async () => {
		const urls: string[] = [];
		const checker = new SteamUpdateChecker((url) => {
			urls.push(url);
			return Promise.resolve(
				steamReply({
					response: { required_version: 101, success: true, up_to_date: false },
				})
			);
		});
		const [a, b] = await Promise.all([
			checker.check(440, "100", NOW),
			checker.check(440, "100", NOW),
		]);
		expect(a).toEqual({ latestVersion: "101", upToDate: false });
		expect(b).toEqual(a);
		await checker.check(440, "100", NOW + 60_000);
		expect(urls).toEqual([
			"https://api.steampowered.com/ISteamApps/UpToDateCheck/v1/?appid=440&version=100",
		]);
		await checker.check(440, "100", NOW + CHECK_CACHE_MS);
		await checker.check(730, "1.42.0.2", NOW);
		expect(urls).toHaveLength(3);
		expect(urls[2]).toContain("appid=730&version=1.42.0.2");
	});

	test("backs off after Steam errors, then recovers", async () => {
		let calls = 0;
		let fail = true;
		const checker = new SteamUpdateChecker(() => {
			calls += 1;
			if (fail) {
				return Promise.reject(new Error("timeout"));
			}
			return Promise.resolve(
				steamReply({ response: { success: true, up_to_date: true } })
			);
		});
		expect(await checker.check(440, "100", NOW)).toBeNull();
		// Within the 5-minute backoff: no request.
		expect(await checker.check(440, "100", NOW + 60_000)).toBeNull();
		expect(calls).toBe(1);
		expect(await checker.check(440, "100", NOW + 5 * 60_000)).toBeNull();
		expect(calls).toBe(2);
		// Second failure: 10 minutes.
		fail = false;
		expect(await checker.check(440, "100", NOW + 10 * 60_000)).toBeNull();
		expect(calls).toBe(2);
		expect(await checker.check(440, "100", NOW + 15 * 60_000)).toEqual({
			upToDate: true,
		});
		expect(calls).toBe(3);
	});

	test("an HTTP error is a failure too", async () => {
		const checker = new SteamUpdateChecker(() =>
			Promise.resolve(steamReply({}, 503))
		);
		expect(await checker.check(440, "100", NOW)).toBeNull();
	});
});

describe("console signal and chat", () => {
	test("MasterRequestRestart lines are a detection", () => {
		expect(isRestartLine("MasterRequestRestart")).toBe(true);
		expect(
			isRestartLine(
				"Your server needs to be restarted in order to receive the latest update."
			)
		).toBe(true);
		expect(isRestartLine("Player connected")).toBe(false);
		noteSteamConsoleLines(
			"s1",
			["hello", "MasterRequestRestart"],
			new Date(NOW)
		);
		noteSteamConsoleLines("s2", ["hello"]);
		expect(takeRestartSignal("s1")?.getTime()).toBe(NOW);
		expect(takeRestartSignal("s1")).toBeNull();
		expect(takeRestartSignal("s2")).toBeNull();
	});

	test("chat lines are quoted and stripped of command breaks", () => {
		expect(
			chatCommand({ chatCommand: "say", validate: "none" }, "Update in 5 min.")
		).toBe('say "Update in 5 min."');
		expect(
			chatCommand({ chatCommand: "say", validate: "none" }, 'a"; quit\nb')
		).toBe('say "a quitb"');
		expect(chatCommand({ validate: "none" }, "hi")).toBeNull();
	});
});
