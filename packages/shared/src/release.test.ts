import { describe, expect, test } from "bun:test";

import {
	ADDON_CATALOG,
	type AddonCatalogEntry,
	addonCatalogEntryDto,
	type CatalogAddonId,
	PAY_WITH_STATUS,
	RELEASED_ADDON_CATALOG,
} from "./addon-catalog";
import { API_ROUTES, buildOpenApiDocument } from "./openapi";
import { PUBLISHED_API_ROUTES } from "./openapi-published";
import { gateOpen, isReleased, releasedRoutes } from "./release";

const PLANNED_IDS = ADDON_CATALOG.filter(
	(entry): entry is AddonCatalogEntry & { id: CatalogAddonId } =>
		entry.status === "planned"
).map((entry) => entry.id);

describe("release gate", () => {
	test("planned add-ons and credits are not released", () => {
		expect(PLANNED_IDS.length).toBeGreaterThan(0);
		for (const id of PLANNED_IDS) {
			expect(isReleased(id)).toBe(false);
		}
		expect(isReleased("credits")).toBe(PAY_WITH_STATUS.credits === "available");
		expect(isReleased("static-ip")).toBe(true);
	});

	test("a gate with several features opens when any one is released", () => {
		const only = (open: string) => (feature: string) => feature === open;
		expect(gateOpen(undefined)).toBe(true);
		expect(gateOpen("website", only("website"))).toBe(true);
		expect(gateOpen("website", only("credits"))).toBe(false);
		expect(
			gateOpen(["database-mysql", "database-redis"], only("database-redis"))
		).toBe(true);
		expect(gateOpen(["database-mysql"], only("website"))).toBe(false);
	});

	test("published routes leave out every route of an unreleased feature", () => {
		const gated = API_ROUTES.filter((route) => route.release !== undefined);
		expect(gated.length).toBeGreaterThan(0);
		for (const route of gated) {
			expect(PUBLISHED_API_ROUTES.includes(route)).toBe(
				gateOpen(route.release)
			);
		}
		expect(PUBLISHED_API_ROUTES).toEqual(releasedRoutes(API_ROUTES));
	});
});

describe("what customers see while features are hidden", () => {
	test("the OpenAPI document names no planned add-on route and no wallet", () => {
		const document = buildOpenApiDocument(PUBLISHED_API_ROUTES, {
			serverUrl: "https://api.test",
			version: "test",
		});
		const paths = Object.keys(document.paths as Record<string, unknown>);
		expect(paths).not.toContain("/api/wallet");
		expect(paths).not.toContain("/api/wallet/charges");
		expect(paths).not.toContain("/api/wallet/packs");
		expect(paths).not.toContain("/api/wallet/checkout");
		expect(paths).not.toContain("/api/wallet/auto-top-up");
		expect(paths).not.toContain("/api/account/addons/priority-support");
		expect(paths).not.toContain("/api/admin/priority-support");
		expect(paths.some((path) => path.includes("/databases"))).toBe(false);
		expect(paths).not.toContain("/api/servers/{id}/backup-storage/quantity");
		// The rest of the backup space routes stay published.
		expect(paths).toContain("/api/servers/{id}/backup-storage");
	});

	test("the catalog lists released entries only, with no credits price", () => {
		expect(RELEASED_ADDON_CATALOG.map((entry) => entry.id)).not.toEqual(
			expect.arrayContaining(PLANNED_IDS)
		);
		for (const entry of RELEASED_ADDON_CATALOG) {
			expect(entry.status).toBe("available");
			const dto = addonCatalogEntryDto(entry, true);
			expect(dto.payWith).not.toContain("credits");
			expect(dto.creditsMonthly).toBeUndefined();
		}
	});
});
