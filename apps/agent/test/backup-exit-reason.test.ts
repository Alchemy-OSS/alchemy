import { describe, expect, test } from "bun:test";

import { archiveExitReason, timeLimit } from "../src/backup-archive-rules";

describe("archiveExitReason (#207)", () => {
	const reason = (code: number, stderr = "", timedOut = false) =>
		archiveExitReason("tar", code, stderr, { reached: () => timedOut });

	test("a stop from outside says Interrupted, whatever tar printed before", () => {
		expect(reason(143)).toBe("Interrupted");
		expect(reason(143, "tar: ./a.log: file changed as we read it")).toBe(
			"Interrupted"
		);
	});

	test("the code of a tool that was really stopped is one of these", async () => {
		const proc = Bun.spawn(["sleep", "30"]);
		proc.kill("SIGTERM");
		expect(reason(await proc.exited)).toBe("Interrupted");
	});

	test("the time limit is named", () => {
		expect(reason(137, "", true)).toBe("Stopped at the time limit");
	});

	test("the limit stops the work and knows that it did", async () => {
		const stopped: string[] = [];
		const cleared = timeLimit(1, () => stopped.push("cleared"));
		cleared.clear();
		const over = Promise.withResolvers<void>();
		const short = timeLimit(5, () => {
			stopped.push("short");
			over.resolve();
		});
		expect(short.reached()).toBe(false);
		await over.promise;
		expect(stopped).toEqual(["short"]);
		expect([short.reached(), cleared.reached()]).toEqual([true, false]);
	});

	test("other failures keep the tool's own words", () => {
		expect(reason(2, "tar: disk error\n")).toBe("tar: disk error");
		expect(reason(2)).toBe("tar exited 2");
	});
});
