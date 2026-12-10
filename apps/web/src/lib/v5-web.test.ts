/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import type { GameServerDto } from "@alchemy/shared/api";
import type { PlanAvailabilityResponse } from "@alchemy/shared/availability";
import { MINECRAFT_EULA } from "@alchemy/shared/game-eula";
import { GAMES } from "@alchemy/shared/games";
import {
	LEGAL_DOCUMENT_IDS,
	LEGAL_PROCESSORS,
	LEGAL_TEMPLATE_BANNER,
	LEGAL_VERSION,
} from "@alchemy/shared/legal";
import { LAUNCH_LOCATIONS } from "@alchemy/shared/locations";
import {
	installOpenLocations,
	openZoneLocations,
} from "@alchemy/shared/open-locations";
import {
	formatCents,
	PLANS,
	STATIC_IP_ADDON,
	USAGE_MINIMUM_MONTHLY_CENTS,
} from "@alchemy/shared/plans";
import { TRIAL } from "@alchemy/shared/trial";

import {
	CONSENT_BANNER_TEXT,
	consentNotice,
	consentPromptKind,
	consentPromptNeeded,
	daysUntilPurge,
	deletionBannerText,
	deletionConfirmed,
	exportFileName,
	scheduledDeletion,
	signUpConsentFields,
} from "./account-data";
import { ApiRequestError } from "./api-request";
import {
	capacityMessage,
	capacityUnavailable,
	planInStockAnywhere,
	planStock,
	regionGroups,
} from "./availability";
import {
	firstBootText,
	MAX_FIRST_BOOT_MINUTES,
	USAGE_MINIMUM_NOTE,
	USAGE_MINIMUM_SHORT,
} from "./copy";
import { estimatedMonthlyCents } from "./dashboard";
import { eulaPromptNeeded, eulaRequiredError, eulaUrl } from "./eula";
import { publicPlayWarnings } from "./gslt";
import { legalPageView, parseLegalDocumentId } from "./legal";
import { LEGAL_TEMPLATES } from "./legal-templates";
import {
	planChoices,
	planDiff,
	retiredPlanSuccessor,
} from "./panel/plan-change";
import { cpuLabel, defaultPlanFor, planRegionsLabel } from "./plans-view";
import {
	isLocalUrl,
	productionDocsUrlProblem,
	resolveDocsUrl,
	resolveSiteUrl,
} from "./site";
import {
	addressMayChangeNote,
	autoWakeBlockedReason,
	monthlyTotalCents,
	runningHourlyCents,
	staticIpChangeRestarts,
	staticIpConfirmText,
	staticIpOffered,
	staticIpPriceLabel,
} from "./static-ip";
import { faqJsonLd, plansJsonLd, serializeJsonLd } from "./structured-data";
import { diagnosticsBlock, supportChannels, supportMailto } from "./support";
import { TRIAL_INACTIVE_DELETION_NOTE } from "./trial";

describe("site URLs (B8, H9)", () => {
	test("docs URL never falls back to localhost in production", () => {
		expect(resolveDocsUrl({ NODE_ENV: "development" })).toBe(
			"http://localhost:4000"
		);
		expect(resolveDocsUrl({ NODE_ENV: "production" })).toBeNull();
		expect(
			resolveDocsUrl({
				NEXT_PUBLIC_DOCS_URL: "https://docs.example.com/",
				NODE_ENV: "production",
			})
		).toBe("https://docs.example.com");
	});
	test("a production build refuses a localhost docs URL", () => {
		const env = {
			NEXT_PUBLIC_DOCS_URL: "http://localhost:4000",
			NODE_ENV: "production",
		};
		expect(productionDocsUrlProblem(env)).toContain("localhost");
		expect(
			productionDocsUrlProblem({ ...env, ALLOW_LOCAL_DOCS_URL: "1" })
		).toBeNull();
		expect(
			productionDocsUrlProblem({ ...env, NODE_ENV: "development" })
		).toBeNull();
		expect(isLocalUrl("http://127.0.0.1:4000")).toBe(true);
		expect(isLocalUrl("not a url")).toBe(false);
		expect(resolveSiteUrl({ NEXT_PUBLIC_SITE_URL: " " })).toBeNull();
	});
});

describe("plans on sale (B1, H10)", () => {
	test("defaults and labels use sellable plans only", () => {
		expect(defaultPlanFor(GAMES.cs2, "hel1")).toBe("blaze");
		expect(defaultPlanFor(GAMES.cs2, "nbg1")).toBeNull();
		expect(defaultPlanFor(GAMES.cs2, "sin")).toBeNull();
		expect(cpuLabel(PLANS.spark)).toBe("2 shared vCPU");
		expect(cpuLabel(PLANS.inferno)).toBe("4 dedicated vCPU");
		expect(planRegionsLabel(PLANS.titan)).toBe("Not on sale");
		expect(planRegionsLabel(PLANS.colossus)).toBe("Europe");
		installOpenLocations(openZoneLocations(["eu", "us", "sin"]));
		try {
			expect(planRegionsLabel(PLANS.colossus)).toBe(
				"Europe, United States and Singapore"
			);
		} finally {
			installOpenLocations(LAUNCH_LOCATIONS);
		}
	});
	test("retired plans stay current and point at their successor", () => {
		const choices = planChoices(PLANS.titan, [PLANS.spark, PLANS.colossus]);
		expect(choices.map((p) => p.id)).toEqual(["titan", "spark", "colossus"]);
		expect(planChoices(PLANS.spark, [PLANS.spark]).length).toBe(1);
		expect(
			retiredPlanSuccessor(PLANS.inferno, (id) => PLANS[id as "blaze"], "hel1")
				?.id
		).toBe("blaze");
		expect(
			retiredPlanSuccessor(PLANS.spark, () => undefined, "hel1")
		).toBeNull();
	});
	test("retired plans move to their successor in every open price zone", () => {
		const lookup = (id: string) => PLANS[id as "blaze" | "colossus"];
		// Europe is always billable, its closed locations included.
		expect(retiredPlanSuccessor(PLANS.inferno, lookup, "fsn1")?.id).toBe(
			"blaze"
		);
		// The US and Singapore only once opened.
		expect(retiredPlanSuccessor(PLANS.inferno, lookup, "ash")).toBeNull();
		installOpenLocations(openZoneLocations(["eu", "us", "sin"]));
		try {
			expect(retiredPlanSuccessor(PLANS.inferno, lookup, "ash")?.id).toBe(
				"blaze"
			);
			expect(retiredPlanSuccessor(PLANS.titan, lookup, "sin")?.id).toBe(
				"colossus"
			);
			expect(
				retiredPlanSuccessor(PLANS.titan, () => undefined, "sin")
			).toBeNull();
		} finally {
			installOpenLocations(LAUNCH_LOCATIONS);
		}
		const rows = planDiff(PLANS.titan, PLANS.colossus, "subscription", true);
		expect(rows.find((r) => r.label === "Data volume")?.to).toBe(
			"200 GB (kept)"
		);
	});
});

describe("availability (B3, M5)", () => {
	const soldOutInHel: Pick<PlanAvailabilityResponse, "plans"> = {
		plans: { blaze: ["fsn1", "nbg1"] },
	};
	test("plan stock per region", () => {
		expect(planStock(PLANS.blaze, "hel1")).toBe("available");
		expect(planStock(PLANS.blaze, "hel1", soldOutInHel)).toBe("sold_out");
		expect(planStock(PLANS.blaze, "ash")).toBe("region_closed");
		// Pricing v3: Germany is closed to new servers, even with stock.
		expect(planStock(PLANS.blaze, "nbg1", soldOutInHel)).toBe("region_closed");
		expect(planStock(PLANS.titan, "hel1")).toBe("not_offered");
		expect(planInStockAnywhere(PLANS.blaze, { plans: {} })).toBe(false);
	});
	test("regions are grouped for the wizard", () => {
		const groups = regionGroups(PLANS.blaze, soldOutInHel);
		// Only the open region is shown (Helsinki; no Germany, US, Singapore).
		const shown = [
			...groups.open.map((o) => o.location.id),
			...groups.unavailable.map((l) => l.id),
		];
		expect(shown.sort()).toEqual(["hel1"]);
		expect("comingSoon" in groups).toBe(false);
		expect(groups.open.find((o) => o.location.id === "hel1")?.stock).toBe(
			"sold_out"
		);
		expect(regionGroups(undefined).unavailable).toEqual([]);
	});
	test("409 capacity_unavailable is parsed", () => {
		const error = new ApiRequestError(409, "capacity_unavailable", "x", {
			location: "nbg1",
			planId: "ember",
			reason: "sold_out",
		});
		const details = capacityUnavailable(error);
		expect(details?.reason).toBe("sold_out");
		expect(details ? capacityMessage(details) : "").toContain("Nuremberg");
		expect(capacityUnavailable(new Error("x"))).toBeNull();
	});
});

describe("static IP add-on (B2)", () => {
	test("prices and offers", () => {
		expect(staticIpPriceLabel("subscription")).toBe("+$4.99/mo");
		expect(staticIpPriceLabel("usage")).toBe("+$0.007/h");
		expect(monthlyTotalCents(PLANS.spark, true)).toBe(
			2399 + STATIC_IP_ADDON.priceMonthlyCents
		);
		expect(runningHourlyCents(PLANS.spark, false)).toBe(5.5);
		expect(staticIpOffered({ addonAvailable: true, trial: true })).toBe(false);
		expect(staticIpOffered({ addonAvailable: undefined, trial: false })).toBe(
			false
		);
	});
	test("auto-wake needs the add-on; trials never", () => {
		expect(autoWakeBlockedReason({ staticIp: false })).toContain("Static IP");
		expect(autoWakeBlockedReason({})).toBeNull();
		expect(
			autoWakeBlockedReason({
				staticIp: false,
				trial: { deletionScheduledAt: null, freeHoursRemaining: 1 },
			})
		).toContain("trial");
		expect(addressMayChangeNote({ platformHostname: "a.play.x" })).toContain(
			"hostname"
		);
	});
	test("the confirmation says when the change restarts the server", () => {
		expect(staticIpChangeRestarts({ status: "active" })).toBe(true);
		expect(staticIpChangeRestarts({ status: "waking" })).toBe(true);
		expect(staticIpChangeRestarts({ status: "hibernated" })).toBe(false);
		const running = staticIpConfirmText({
			billingNote: "Billed monthly.",
			enable: true,
			restarts: true,
		});
		expect(running).toContain("restarts");
		expect(running).toContain("Billed monthly.");
		expect(
			staticIpConfirmText({ billingNote: "", enable: false, restarts: false })
		).not.toContain("restarts");
	});
	test("dashboard estimate counts an explicit add-on only", () => {
		const server = {
			billing: {
				currentPeriodEnd: null,
				mode: "subscription",
				subscriptionId: null,
			},
			planId: "spark",
			status: "active",
		} as const;
		expect(estimatedMonthlyCents(server)).toBe(2399);
		expect(estimatedMonthlyCents({ ...server, staticIp: true })).toBe(2898);
	});
});

describe("EULA (B7) and GSLT (B10)", () => {
	test("panel prompt and error parsing", () => {
		const eula = {
			acceptedAt: null,
			acceptedBy: null,
			required: true,
			url: MINECRAFT_EULA.url,
		};
		expect(eulaPromptNeeded({ eula, status: "active" })).toBe(true);
		expect(eulaPromptNeeded({ eula, status: "deleting" })).toBe(false);
		expect(eulaPromptNeeded({ status: "active" })).toBe(false);
		expect(eulaUrl({})).toBe("https://aka.ms/MinecraftEULA");
		const error = new ApiRequestError(409, "eula_required", "x");
		expect(eulaRequiredError(error)?.url).toBe(MINECRAFT_EULA.url);
		expect(eulaRequiredError(new Error("x"))).toBeNull();
	});
	test("CS2 without a token is LAN-only; TF2 gets an advisory", () => {
		const cs2 = publicPlayWarnings(GAMES.cs2, {});
		expect(cs2[0]?.severity).toBe("blocking");
		expect(cs2[0]?.message).toContain("LAN-only");
		expect(publicPlayWarnings(GAMES.cs2, { SRCDS_TOKEN: "••••••" })).toEqual(
			[]
		);
		expect(publicPlayWarnings(GAMES.tf2, {})[0]?.severity).toBe("advisory");
		expect(publicPlayWarnings(GAMES["minecraft-java"], {})).toEqual([]);
	});
});

describe("legal (B6)", () => {
	test("templates render with placeholders and the banner rule", () => {
		const draft = legalPageView("privacy", {}, true);
		expect(draft.banner).toBe(true);
		expect(draft.missing.length).toBe(4);
		expect(JSON.stringify(draft.sections)).toContain("{{CONTACT_EMAIL}}");
		expect(draft.processors).toBe(LEGAL_PROCESSORS);
		const full = legalPageView(
			"terms",
			{
				COMPANY_NAME: "Acme GmbH",
				CONTACT_EMAIL: "legal@acme.test",
				EFFECTIVE_DATE: "2026-11-01",
				JURISDICTION: "Germany",
			},
			true
		);
		expect(full.banner).toBe(false);
		expect(JSON.stringify(full)).not.toContain("{{");
		expect(legalPageView("terms", {}, false).banner).toBe(true);
		expect(LEGAL_TEMPLATE_BANNER).toContain("counsel");
		expect(parseLegalDocumentId("refunds")).toBe("refunds");
		expect(parseLegalDocumentId("cookies")).toBeNull();
	});
	test("the acceptable use policy covers the required bans", () => {
		const text = JSON.stringify(LEGAL_TEMPLATES["acceptable-use"]);
		for (const term of [
			"mining",
			"proxies",
			"spam",
			"several accounts",
			"EULA",
		]) {
			expect(text.toLowerCase()).toContain(term.toLowerCase());
		}
		// No free trials, ever: the legal texts never mention one.
		const legal = JSON.stringify(LEGAL_TEMPLATES).toLowerCase();
		expect(legal).not.toContain("trial");
	});
	test("no legal document offers or mentions a trial", () => {
		// Alchemy has no free trial and no free tier: the rendered terms,
		// privacy, acceptable use and refund pages must never promise one.
		const config = {
			COMPANY_NAME: "Acme GmbH",
			CONTACT_EMAIL: "legal@acme.test",
			EFFECTIVE_DATE: "2026-11-01",
			JURISDICTION: "Germany",
		};
		expect(Object.keys(LEGAL_TEMPLATES).length).toBe(LEGAL_DOCUMENT_IDS.length);
		for (const id of LEGAL_DOCUMENT_IDS) {
			for (const view of [
				legalPageView(id, {}, true),
				legalPageView(id, config, true),
			]) {
				const text = JSON.stringify([view.summary, view.sections]);
				expect(text.toLowerCase()).not.toContain("trial");
				expect(text.toLowerCase()).not.toContain("for free");
				expect(text.toLowerCase()).not.toContain("no card");
				// The product is "Alchemy", and a customer reads "sleep", not "hibernate".
				expect(text.toLowerCase()).not.toContain("game cloud");
				expect(text.toLowerCase()).not.toContain("hibernat");
			}
		}
		const [refunds] = legalPageView("refunds", config, true).sections;
		expect(refunds?.heading).toBe("1. How you pay");
		expect(refunds?.paragraphs?.join(" ")).toContain(
			"a 10-minute session counts as one hour"
		);
	});
	test("consent state", () => {
		expect(signUpConsentFields()).toEqual({
			acceptTerms: true,
			termsVersion: LEGAL_VERSION,
		});
		const consent = {
			currentVersion: LEGAL_VERSION,
			required: true,
			termsAcceptedAt: null,
			termsVersion: "2026-01-01",
		};
		expect(consentPromptNeeded({ consent })).toBe(true);
		expect(consentPromptNeeded({})).toBe(false);
		expect(consentPromptNeeded(undefined)).toBe(false);
		expect(consentPromptKind({ consent })).toBe("updated");
		expect(
			consentPromptKind({ consent: { ...consent, termsVersion: null } })
		).toBe("first");
	});
});

describe("account deletion and export (H7)", () => {
	const now = Date.parse("2026-10-24T00:00:00Z");
	const deletion = {
		pendingServerTeardowns: 2,
		purgeAt: "2026-11-07T00:00:00Z",
		requestedAt: "2026-10-24T00:00:00Z",
		state: "scheduled" as const,
	};
	test("banner and confirmation", () => {
		expect(scheduledDeletion({ deletion })).toBe(deletion);
		expect(
			scheduledDeletion({ deletion: { ...deletion, state: "none" } })
		).toBeNull();
		expect(daysUntilPurge(deletion, now)).toBe(14);
		expect(deletionBannerText(deletion, now)).toContain("in 14 days");
		expect(deletionBannerText(deletion, now)).toContain("2 servers are");
		expect(deletionConfirmed(" Me@Example.com ", "me@example.com")).toBe(true);
		expect(deletionConfirmed("", "")).toBe(false);
		expect(exportFileName("u/1", new Date(now))).toBe(
			"alchemy-account-u1-2026-10-24.json"
		);
	});
});

describe("support, SEO and copy (H8, H9, H10)", () => {
	test("diagnostics contain identifiers only", () => {
		const server = {
			agentConnected: true,
			gameId: "cs2",
			id: "srv1",
			lastSeenAt: null,
			location: "nbg1",
			planId: "blaze",
			powerState: "running",
			slug: "abc",
			staticIp: false,
			status: "active",
			statusMessage: null,
			variables: { SRCDS_TOKEN: "secret" },
		} as unknown as GameServerDto;
		const block = diagnosticsBlock(server, { now: new Date(0) });
		expect(block).toContain("srv1 (gs-abc)");
		expect(block).toContain("Static IP: no");
		expect(block).not.toContain("secret");
		expect(supportMailto("a@b.c", "Hi there", "x y")).toBe(
			"mailto:a@b.c?subject=Hi%20there&body=x%20y"
		);
		expect(supportChannels({ supportEmail: " " }).email).toBeNull();
	});
	test("JSON-LD is escaped", () => {
		expect(serializeJsonLd({ a: "</script>" })).not.toContain("</script>");
		const faq = faqJsonLd([
			{ answer: "Yes", question: "Q?" },
			{ answer: { node: true }, question: "Skip" },
		]);
		expect((faq.mainEntity as unknown[]).length).toBe(1);
		const offers = plansJsonLd([PLANS.spark], "https://x.test").offers as {
			price: string;
		}[];
		expect(offers[0]?.price).toBe("23.99");
	});
	test("first-boot times replace 'under a minute'", () => {
		expect(firstBootText(GAMES.cs2)).toBe("up to 30 minutes");
		expect(firstBootText(undefined)).toBe("a few minutes");
		expect(MAX_FIRST_BOOT_MINUTES).toBe(30);
	});
});

describe("review fixes: consent exits, usage minimum, trial deletion", () => {
	const consent = {
		currentVersion: LEGAL_VERSION,
		required: true,
		termsAcceptedAt: null,
		termsVersion: "2026-01-01",
	};
	const pending = { consent };
	test("consent dialog never blocks the exit paths", () => {
		expect(
			consentNotice({
				account: pending,
				dismissed: false,
				pathname: "/dashboard",
			})
		).toBe("dialog");
		for (const pathname of [
			"/account/data",
			"/support",
			"/legal/terms",
			"/legal",
		]) {
			expect(
				consentNotice({ account: pending, dismissed: false, pathname })
			).toBe("banner");
		}
		expect(
			consentNotice({
				account: pending,
				dismissed: true,
				pathname: "/dashboard",
			})
		).toBe("banner");
		expect(
			consentNotice({
				account: pending,
				dismissed: false,
				pathname: "/supporters",
			})
		).toBe("dialog");
		expect(
			consentNotice({
				account: { consent: { ...consent, required: false } },
				dismissed: false,
				pathname: "/dashboard",
			})
		).toBeNull();
		expect(CONSENT_BANNER_TEXT).toContain("delete");
	});
	test("usage minimum is disclosed", () => {
		const amount = formatCents(USAGE_MINIMUM_MONTHLY_CENTS);
		expect(amount).toBe("$3.00");
		expect(USAGE_MINIMUM_NOTE).toContain(amount);
		expect(USAGE_MINIMUM_SHORT).toContain(amount);
	});
	test("trial card mentions the inactivity deletion and warning", () => {
		expect(TRIAL_INACTIVE_DELETION_NOTE).toContain(
			`${TRIAL.inactiveDeleteDays} days without use`
		);
		expect(TRIAL_INACTIVE_DELETION_NOTE).toContain(
			`${TRIAL.deletionWarningDays} days before`
		);
	});
});
