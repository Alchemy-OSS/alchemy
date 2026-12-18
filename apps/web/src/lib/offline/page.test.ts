import { describe, expect, test } from "bun:test";

import { firstFontFamily, fontFileUrl } from "./font";
import { OFFLINE_COPY, offlineBody, offlinePageHtml } from "./page";

const OPTIONS = {
	mark: { path: "M0 0H1V1Z", viewBox: "0 0 1 1" },
	name: "Alchemy",
	shortName: "Alchemy",
};

describe("offline page", () => {
	test("says the connection dropped and the servers keep running", () => {
		const html = offlinePageHtml(OPTIONS);
		expect(html).toContain(OFFLINE_COPY.heading.replace("'", "&#39;"));
		expect(offlineBody("Alchemy")).toContain(
			"Your connection to Alchemy dropped"
		);
		expect(offlineBody("Alchemy")).toContain("Your servers keep running");
		expect(html).toContain('<button id="retry" type="button">Retry</button>');
		expect(html).toContain('role="status"');
	});

	test("retries on reconnect and follows the site's theme", () => {
		const html = offlinePageHtml(OPTIONS);
		expect(html).toContain('addEventListener("online"');
		expect(html).toContain('localStorage.getItem("theme")');
		expect(html).toContain(":root.dark{");
		expect(html).toContain("prefers-color-scheme:dark");
		expect(html).toContain("/offline/geist.woff2");
	});

	test("escapes the brand and keeps a bad colour out of the styles", () => {
		const html = offlinePageHtml({
			name: "<b>Evil</b>",
			primaryColor: "red}</style><script>alert(1)</script>",
			shortName: 'E"vil',
		});
		expect(html).not.toContain("<b>Evil</b>");
		expect(html).toContain("&lt;b&gt;Evil&lt;/b&gt;");
		expect(html).not.toContain("alert(1)");
		expect(html).not.toContain("<svg");
		expect(html).not.toContain("--brand-primary:");
	});

	test("uses a brand colour for the button", () => {
		const html = offlinePageHtml({
			...OPTIONS,
			primaryColor: "oklch(0.6 0.2 30)",
		});
		expect(html).toContain(":root{--brand-primary:oklch(0.6 0.2 30)}");
	});
});

describe("site font lookup", () => {
	test("reads the first family of a list", () => {
		expect(firstFontFamily("'Geist', 'Geist Fallback'")).toBe("Geist");
		expect(firstFontFamily('"__Geist_e8ce0c"')).toBe("__Geist_e8ce0c");
		expect(firstFontFamily("")).toBeNull();
	});

	test("finds the woff2 of that family, resolved against its stylesheet", () => {
		const base = "https://panel.example/_next/static/css/app.css";
		const faces = [
			{ base, family: '"Geist Fallback"', src: 'local("Arial")' },
			{
				base,
				family: '"Geist Mono"',
				src: 'url("../media/mono.woff2") format("woff2")',
			},
			{
				base,
				family: '"Geist"',
				src: 'url("../media/sans-s.p.woff2") format("woff2")',
			},
		];
		expect(fontFileUrl(faces, "Geist")).toBe(
			"https://panel.example/_next/static/media/sans-s.p.woff2"
		);
		expect(fontFileUrl(faces, "Inter")).toBeNull();
	});
});
