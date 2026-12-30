/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { GAMES } from "@alchemy/shared/games";
import {
	installOpenLocations,
	openZoneLocations,
} from "@alchemy/shared/open-locations";
import { LAUNCH_LOCATIONS } from "@alchemy/shared/plans";
import { TRIAL } from "@alchemy/shared/trial";

import {
	buildCreateInput,
	defaultVariables,
	deploySearchParams,
	firstIncompleteStep,
	initialDeployState,
	isLocationAllowed,
	isPlanAllowed,
	maxReachableStep,
	reconcileLocation,
	withTrial,
} from "./deploy-state";

const suggest = () => "Suggested";

describe("deploy-state", () => {
	test("rejects plans that cannot run the game", () => {
		expect(isPlanAllowed("spark", "cs2")).toBe(false);
		expect(isPlanAllowed("blaze", "cs2")).toBe(true);
	});

	test("builds a create input with only overridden variables", () => {
		const game = GAMES.tf2;
		const result = buildCreateInput({
			gameId: "tf2",
			location: "hel1",
			name: "  My TF2  ",
			planId: "spark",
			variables: {
				...defaultVariables(game),
				SRCDS_MAXPLAYERS: "32",
				SRCDS_RCONPW: "hunter2",
			},
		});
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.input.name).toBe("My TF2");
			expect(result.input.variables).toEqual({
				SRCDS_MAXPLAYERS: "32",
				SRCDS_RCONPW: "hunter2",
			});
		}
	});

	test("reports field errors", () => {
		const result = buildCreateInput({
			gameId: "tf2",
			location: null,
			name: "x",
			planId: "spark",
			variables: { ...defaultVariables(GAMES.tf2), SRCDS_MAXPLAYERS: "lots" },
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(Object.keys(result.errors).sort()).toEqual([
				"SRCDS_MAXPLAYERS",
				"location",
				"name",
			]);
		}
	});

	test("checks the plan/region pair", () => {
		expect(isLocationAllowed("spark", "hel1")).toBe(true);
		// Pricing v3: new servers go to Helsinki only.
		expect(isLocationAllowed("spark", "fsn1")).toBe(false);
		expect(isLocationAllowed("spark", "ash")).toBe(false);
		// v5: retired plans and coming-soon regions are never offered.
		expect(isLocationAllowed("titan", "ash")).toBe(false);
		expect(isLocationAllowed("titan", "hel1")).toBe(false);
		expect(isLocationAllowed("colossus", "hel1")).toBe(true);
		expect(isLocationAllowed("colossus", "nbg1")).toBe(false);
		expect(isLocationAllowed(null, "ash")).toBe(false);
		const result = buildCreateInput({
			gameId: "tf2",
			location: "sin",
			name: "My TF2",
			planId: "spark",
			variables: defaultVariables(GAMES.tf2),
		});
		// Singapore is closed until its zone opens.
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(Object.keys(result.errors)).toEqual(["location"]);
		}
		// Once opened it sells the plan (at its own price): the pair is valid.
		installOpenLocations(openZoneLocations(["eu", "sin"]));
		try {
			expect(isLocationAllowed("spark", "sin")).toBe(true);
			expect(isLocationAllowed("spark", "fsn1")).toBe(false);
			expect(
				buildCreateInput({
					gameId: "tf2",
					location: "sin",
					name: "My TF2",
					planId: "spark",
					variables: defaultVariables(GAMES.tf2),
				}).ok
			).toBe(true);
		} finally {
			installOpenLocations(LAUNCH_LOCATIONS);
		}
	});

	test("firstIncompleteStep", () => {
		expect(
			firstIncompleteStep({
				gameId: null,
				location: null,
				name: "",
				planId: null,
				variables: {},
			})
		).toBe(0);
		expect(
			firstIncompleteStep({
				gameId: "cs2",
				location: null,
				name: "",
				planId: null,
				variables: {},
			})
		).toBe(1);
	});

	test("URL state round-trips (U7)", () => {
		const state = initialDeployState(
			new URLSearchParams(
				"game=cs2&plan=blaze&location=hel1&name=Scrims&step=4"
			),
			suggest
		);
		expect(state.draft).toMatchObject({
			gameId: "cs2",
			location: "hel1",
			name: "Scrims",
			planId: "blaze",
		});
		expect(state.step).toBe(3);
		expect(state.nameFromUrl).toBe(true);
		const params = deploySearchParams(state.draft, state.step);
		expect(params.toString()).toBe(
			"game=cs2&plan=blaze&location=hel1&name=Scrims&step=4"
		);
	});

	test("an untouched (auto-suggested) name is not mirrored in the URL", () => {
		const state = initialDeployState(new URLSearchParams("game=cs2"), suggest);
		const params = deploySearchParams(state.draft, 1, false);
		expect(params.has("name")).toBe(false);
		const restored = initialDeployState(params, () => "Fresh");
		expect(restored.nameFromUrl).toBe(false);
		expect(restored.draft.name).toBe("Fresh");
		expect(deploySearchParams(state.draft, 1, true).get("name")).toBe(
			"Suggested"
		);
	});

	test("a game deep link preselects the recommended plan on the plan step (U1)", () => {
		const state = initialDeployState(new URLSearchParams("game=cs2"), suggest);
		expect(state.draft.planId).toBe("blaze");
		expect(state.draft.name).toBe("Suggested");
		expect(state.nameFromUrl).toBe(false);
		expect(state.step).toBe(1);
	});

	test("money review #3: a link without a region preselects Helsinki", () => {
		const state = initialDeployState(new URLSearchParams("game=cs2"), suggest);
		expect(state.draft.location).toBe("hel1");
		// Still lands on the plan step, where the region is shown.
		expect(state.step).toBe(1);
		// A region the link names is kept while it is open.
		installOpenLocations(["hel1", "sin"]);
		try {
			const picked = initialDeployState(
				new URLSearchParams("game=cs2&location=sin"),
				suggest
			);
			expect(picked.draft.location).toBe("sin");
		} finally {
			installOpenLocations(LAUNCH_LOCATIONS);
		}
		// A closed one (Falkenstein, since pricing v3) is dropped.
		const closed = initialDeployState(
			new URLSearchParams("game=cs2&location=fsn1"),
			suggest
		);
		expect(closed.draft.location).toBeNull();
	});

	test("the catalog's open regions replace a closed preselected Helsinki", () => {
		const { draft } = initialDeployState(
			new URLSearchParams("game=cs2&plan=blaze"),
			suggest
		);
		expect(draft.location).toBe("hel1");
		installOpenLocations(["southeastasia", "malaysiawest"]);
		try {
			expect(reconcileLocation(draft, null).location).toBeNull();
			expect(reconcileLocation(draft, "malaysiawest").location).toBe(
				"malaysiawest"
			);
			const open = { ...draft, location: "southeastasia" as const };
			expect(reconcileLocation(open, "malaysiawest")).toBe(open);
		} finally {
			installOpenLocations(LAUNCH_LOCATIONS);
		}
		expect(reconcileLocation(draft, null)).toBe(draft);
	});

	test("#137: a reload opens the linked step once its region is known", () => {
		const read = (query: string) =>
			initialDeployState(new URLSearchParams(query), suggest);
		const last = "game=cs2&plan=blaze&location=malaysiawest&step=4";
		// Before the catalog the region is unknown, so the region step opens.
		expect(read(last).step).toBe(2);
		installOpenLocations(["southeastasia", "malaysiawest"]);
		try {
			expect(read(last).step).toBe(3);
			// A region that stays closed does not open the last step.
			expect(read(last.replace("malaysiawest", "hel1")).step).toBe(2);
		} finally {
			installOpenLocations(LAUNCH_LOCATIONS);
		}
	});

	test("invalid URL values are dropped and the step is clamped", () => {
		const state = initialDeployState(
			new URLSearchParams("game=tf2&plan=spark&location=mars1&step=4"),
			suggest
		);
		// An unknown region is dropped.
		expect(state.draft.location).toBeNull();
		expect(state.step).toBe(maxReachableStep(state.draft));
		expect(state.step).toBe(2);
		const junk = initialDeployState(
			new URLSearchParams("game=nope&plan=nope&location=mars&step=9"),
			suggest
		);
		expect(junk.draft).toMatchObject({
			gameId: null,
			location: null,
			planId: null,
		});
		expect(junk.step).toBe(0);
	});

	test("v5: retired plans are not offered for new servers", () => {
		expect(isPlanAllowed("inferno", "minecraft-java")).toBe(false);
		expect(isPlanAllowed("colossus", "cs2")).toBe(true);
		const state = initialDeployState(
			new URLSearchParams("game=cs2&plan=titan&location=ash"),
			suggest
		);
		// Titan is retired and Ashburn is not an open region: both dropped.
		expect(state.draft.planId).toBe("blaze");
		expect(state.draft.location).toBeNull();
	});

	test("v5 B7: Minecraft needs the EULA accepted", () => {
		const draft = {
			gameId: "minecraft-java" as const,
			location: "hel1" as const,
			name: "Survival",
			planId: "ember" as const,
			variables: defaultVariables(GAMES["minecraft-java"]),
		};
		const refused = buildCreateInput(draft);
		expect(refused.ok).toBe(false);
		if (!refused.ok) {
			expect(Object.keys(refused.errors)).toEqual(["acceptEula"]);
		}
		const accepted = buildCreateInput({ ...draft, acceptEula: true });
		expect(accepted.ok).toBe(true);
		if (accepted.ok) {
			expect(accepted.input.acceptEula).toBe(true);
			expect("staticIp" in accepted.input).toBe(false);
		}
		// Games without an EULA never send the flag.
		const tf2 = buildCreateInput({
			acceptEula: true,
			gameId: "tf2",
			location: "hel1",
			name: "Pubs",
			planId: "spark",
			variables: defaultVariables(GAMES.tf2),
		});
		expect(tf2.ok).toBe(true);
		expect(tf2.ok && "acceptEula" in tf2.input).toBe(false);
	});

	test("v5 B2: the static IP add-on is sent, but never for trials", () => {
		const draft = {
			acceptEula: true,
			gameId: "minecraft-java" as const,
			location: "hel1" as const,
			name: "Survival",
			planId: "ember" as const,
			staticIp: true,
			variables: defaultVariables(GAMES["minecraft-java"]),
		};
		const paid = buildCreateInput(draft);
		expect(paid.ok && paid.input.staticIp).toBe(true);
		const trial = withTrial(draft, true);
		expect(trial.staticIp).toBe(false);
		expect(trial.planId).toBe(TRIAL.planId);
		const built = buildCreateInput(trial);
		expect(built.ok && "staticIp" in built.input).toBe(false);
		const params = deploySearchParams(draft, 3);
		expect(params.get("staticIp")).toBe("1");
		expect(initialDeployState(params, suggest).draft.staticIp).toBe(true);
	});

	test("#99: the tier is sent where there is one and kept in the address", () => {
		const draft = {
			gameId: "tf2" as const,
			location: "hel1" as const,
			name: "Pubs",
			planId: "spark" as const,
			variables: defaultVariables(GAMES.tf2),
		};
		const value = buildCreateInput(draft, "value");
		expect(value.ok && value.input.capacityTier).toBe("value");
		const none = buildCreateInput(draft);
		expect(none.ok && "capacityTier" in none.input).toBe(false);
		const trial = buildCreateInput(withTrial(draft, true), "value");
		expect(trial.ok && "capacityTier" in trial.input).toBe(false);
		const picked = { ...draft, capacityTier: "performance" as const };
		const params = deploySearchParams(picked, 2);
		expect(params.get("tier")).toBe("performance");
		const restored = initialDeployState(params, suggest).draft;
		expect(restored.capacityTier).toBe("performance");
		const unknown = new URLSearchParams("game=tf2&tier=cheapest");
		const dropped = initialDeployState(unknown, suggest).draft;
		expect(dropped.capacityTier).toBeUndefined();
	});
});
