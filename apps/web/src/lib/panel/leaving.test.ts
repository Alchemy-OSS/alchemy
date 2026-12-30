/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { endLeaving, startLeaving } from "./leaving";

describe("leaving a server (#261)", () => {
	test("the notice of a leave counts once, a later removal is news again", () => {
		startLeaving("a");
		expect(endLeaving("a")).toBe(true);
		expect(endLeaving("a")).toBe(false);
	});

	test("leaving one server says nothing about another", () => {
		startLeaving("a");
		expect(endLeaving("b")).toBe(false);
		expect(endLeaving("a")).toBe(true);
	});
});
