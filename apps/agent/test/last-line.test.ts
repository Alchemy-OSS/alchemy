import { describe, expect, test } from "bun:test";

import { lastLine, lastLines } from "../src/util";

describe("lastLine", () => {
	test("names docker's real error, not its --help hint", () => {
		const stderr = [
			"docker: Error response from daemon: range of CPUs is from 0.01 to 4.00, as there are only 4 CPUs available",
			"",
			"Run 'docker run --help' for more information",
			"",
		].join("\n");
		expect(lastLine(stderr)).toBe(
			"docker: Error response from daemon: range of CPUs is from 0.01 to 4.00, as there are only 4 CPUs available"
		);
	});

	test("keeps the last non-empty line otherwise", () => {
		expect(lastLine("first\n  second  \n\n")).toBe("second");
		expect(lastLine("")).toBe("");
		expect(lastLine("Run 'docker run --help' for more information")).toBe("");
	});

	test("lastLines keeps the cause above the last line", () => {
		const stderr = [
			"Unable to find image 'x' locally",
			"docker: Error response from daemon: failed to create task",
			"error mounting /var/lib/alchemy-node/data: permission denied",
			"",
			"Run 'docker run --help' for more information",
		].join("\n");
		expect(lastLines(stderr, 2)).toBe(
			"docker: Error response from daemon: failed to create task | error mounting /var/lib/alchemy-node/data: permission denied"
		);
		expect(lastLines(stderr, 5).split(" | ")).toHaveLength(3);
		expect(lastLines("only", 0)).toBe("only");
	});
});
