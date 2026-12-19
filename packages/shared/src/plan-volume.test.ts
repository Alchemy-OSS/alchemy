import { describe, expect, test } from "bun:test";

import { planVolumeGbIn, volumeFloorGb } from "./plan-volume";
import { PLANS } from "./plans";

/**
 * Issue #100: storage per plan went up (Small 50 GB, Medium 80 GB, Large
 * 120 GB, Large Dedicated 160 GB) where new servers are sold (Azure
 * regions). Hetzner locations keep the Volume sizes their prices cover.
 * A server's disk only ever grows to its plan's size.
 */
describe("storage per plan (issue #100)", () => {
	test("the plans' storage", () => {
		expect(
			Object.fromEntries(
				Object.values(PLANS).map((plan) => [plan.id, plan.volumeGb])
			)
		).toEqual({
			blaze: 120,
			colossus: 160,
			ember: 80,
			inferno: 160,
			spark: 50,
			titan: 200,
		});
	});

	test("Azure regions get the plan's storage; Hetzner locations their Volume size", () => {
		expect(planVolumeGbIn("spark", "southeastasia")).toBe(50);
		expect(planVolumeGbIn("ember", "westeurope")).toBe(80);
		expect(planVolumeGbIn("blaze", "eastus")).toBe(120);
		expect(planVolumeGbIn("spark", "fsn1")).toBe(15);
		expect(planVolumeGbIn("ember", "hel1")).toBe(30);
		expect(planVolumeGbIn("blaze", "ash")).toBe(80);
		expect(planVolumeGbIn("inferno", "fsn1")).toBe(160);
		// No location known: the plan's own size.
		expect(planVolumeGbIn("spark", null)).toBe(50);
	});

	test("the floor grows a smaller disk to the plan's size", () => {
		expect(
			volumeFloorGb({
				location: "southeastasia",
				planId: "spark",
				storedVolumeGb: 15,
				volumeExists: true,
			})
		).toBe(50);
		expect(
			volumeFloorGb({
				location: "southeastasia",
				planId: "blaze",
				storedVolumeGb: 80,
				volumeExists: true,
			})
		).toBe(120);
		expect(
			volumeFloorGb({
				location: "westeurope",
				planId: "ember",
				storedVolumeGb: null,
				volumeExists: false,
			})
		).toBe(80);
	});

	test("the floor never shrinks a disk that is already bigger", () => {
		expect(
			volumeFloorGb({
				location: "southeastasia",
				planId: "spark",
				storedVolumeGb: 120,
				volumeExists: true,
			})
		).toBe(120);
		expect(
			volumeFloorGb({
				location: "fsn1",
				planId: "spark",
				storedVolumeGb: 50,
				volumeExists: true,
			})
		).toBe(50);
		// A Volume of unknown size counts at its pre-v5 size (titan: 200).
		expect(
			volumeFloorGb({
				location: "fsn1",
				planId: "titan",
				storedVolumeGb: null,
				volumeExists: true,
			})
		).toBe(200);
	});
});
