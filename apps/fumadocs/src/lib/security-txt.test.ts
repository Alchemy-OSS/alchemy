import { describe, expect, it } from "bun:test";

import { SECURITY_TXT_PATH, securityTxtResponse } from "./security-txt";

describe("securityTxtResponse", () => {
  it("redirects to the main site's security.txt", () => {
    const response = securityTxtResponse("https://alchemy.example");
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe(
      `https://alchemy.example${SECURITY_TXT_PATH}`,
    );
  });

  it("answers 404 without a main site, never an invalid file", async () => {
    const response = securityTxtResponse(null);
    expect(response.status).toBe(404);
    expect(await response.text()).toContain("No security contact");
  });
});

describe("security.txt routes", () => {
  it("both locations answer with the shared policy redirect", async () => {
    const wellKnown = await import("../app/.well-known/security.txt/route");
    const legacy = await import("../app/security.txt/route");
    for (const route of [wellKnown, legacy]) {
      const response = route.GET();
      // The test runner has no NEXT_PUBLIC_SITE_URL and is not production, so
      // the site falls back to the local web app (lib/site.ts).
      expect(response.status).toBe(308);
      expect(response.headers.get("location")).toBe(
        `http://localhost:3001${SECURITY_TXT_PATH}`,
      );
    }
  });
});
