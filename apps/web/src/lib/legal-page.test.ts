/// <reference types="bun" />
import { describe, expect, it } from "bun:test";

import {
	legalDateLabel,
	legalMarkdown,
	legalPageView,
	legalSectionId,
} from "./legal";

describe("legal page helpers", () => {
	it("makes anchor ids without the section number", () => {
		expect(legalSectionId("4. Games and third-party licenses")).toBe(
			"games-and-third-party-licenses"
		);
		expect(legalSectionId("10. Law and contact")).toBe("law-and-contact");
	});

	it("gives every section of every document a unique id", () => {
		for (const id of [
			"terms",
			"privacy",
			"acceptable-use",
			"refunds",
		] as const) {
			const ids = legalPageView(id, {}, false).sections.map((s) =>
				legalSectionId(s.heading)
			);
			expect(new Set(ids).size).toBe(ids.length);
			expect(ids.every((value) => value.length > 0)).toBe(true);
		}
	});

	it("formats the version as a date", () => {
		expect(legalDateLabel("2026-10-24")).toBe("24 October 2026");
		expect(legalDateLabel("2026-10-24.2")).toBe("24 October 2026");
		expect(legalDateLabel("draft")).toBe("draft");
	});

	it("exports the page as Markdown with every heading and the processors", () => {
		const view = legalPageView("privacy", {}, false);
		const markdown = legalMarkdown(view);
		expect(markdown.startsWith(`# ${view.title}\n`)).toBe(true);
		for (const section of view.sections) {
			expect(markdown).toContain(`## ${section.heading}`);
		}
		expect(markdown).toContain("| Processor | Purpose |");
	});
});
