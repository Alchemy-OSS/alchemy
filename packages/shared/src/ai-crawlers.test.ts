import { describe, expect, test } from "bun:test";

import { AI_CRAWLERS, buildRobots, indexingSwitchOn } from "./ai-crawlers";

const PRIVATE = ["/dashboard", "/servers"];

describe("buildRobots", () => {
	test("indexing off closes everything to every crawler, with no sitemap", () => {
		const robots = buildRobots({
			baseUrl: "https://alchemy.example",
			indexable: false,
			privatePaths: PRIVATE,
		});
		expect(robots).toEqual({ rules: [{ disallow: "/", userAgent: "*" }] });
	});

	test("no base URL is treated as off even when the switch is on", () => {
		const robots = buildRobots({
			baseUrl: null,
			indexable: true,
			privatePaths: PRIVATE,
		});
		expect(robots).toEqual({ rules: [{ disallow: "/", userAgent: "*" }] });
	});

	test("indexing on lets AI crawlers read public pages and keeps private paths closed to them", () => {
		const robots = buildRobots({
			agentPaths: ["/llms.txt"],
			baseUrl: "https://alchemy.example",
			indexable: true,
			privatePaths: PRIVATE,
		});
		expect(robots.sitemap).toBe("https://alchemy.example/sitemap.xml");
		expect(robots.host).toBe("https://alchemy.example");
		const everyone = robots.rules.find((rule) => rule.userAgent === "*");
		expect(everyone?.disallow).toEqual(PRIVATE);
		const agents = robots.rules.find((rule) => Array.isArray(rule.userAgent));
		// A crawler named in a group ignores "*", so the AI group must repeat them.
		expect(agents?.disallow).toEqual(PRIVATE);
		expect(agents?.allow).toEqual(["/", "/llms.txt"]);
		expect(agents?.userAgent).toEqual([...AI_CRAWLERS]);
	});
});

describe("indexingSwitchOn", () => {
	test("accepts 1 and true in any case", () => {
		expect(indexingSwitchOn("1")).toBe(true);
		expect(indexingSwitchOn(" TRUE ")).toBe(true);
	});

	test("anything else, or unset, is off", () => {
		for (const value of [undefined, "", "0", "false", "yes", "on"]) {
			expect(indexingSwitchOn(value)).toBe(false);
		}
	});
});
