import { describe, expect, test } from "bun:test";

import {
	ACCOUNT_DELETION_GRACE_DAYS,
	AccountDeletionStatusDtoSchema,
	accountPurgeAt,
	deletionConfirmationMatches,
	RequestAccountDeletionInputSchema,
} from "./account-deletion";
import {
	AccountDtoSchema,
	AccountExportDtoSchema,
	CreateServerInputSchema,
} from "./api";
import { eulaEnvAllowed, gameRequiresEula, MINECRAFT_EULA } from "./game-eula";
import { GAME_LIST, GAMES } from "./games";
import { missingPublicPlayVariables, resolveGameEnv } from "./games-env";
import {
	consentStatus,
	LEGAL_DOCUMENT_LIST,
	LEGAL_TEMPLATE_BANNER,
	LEGAL_VERSION,
	LegalVersionSchema,
	legalConfigFromEnv,
	missingLegalPlaceholders,
	needsConsent,
	renderLegalTemplate,
	SignUpConsentSchema,
	showLegalTemplateBanner,
} from "./legal";
import { serverDto } from "./v5-server-fixture";

// Account-facing parts of the v5 contract: legal consent, game EULAs and
// account deletion and export. Plans, availability and wire gating stay in
// v5-contract.test.ts.

const java = GAMES["minecraft-java"];

describe("v5 legal and consent (B6)", () => {
	test("templates keep unset placeholders visible", () => {
		const config = legalConfigFromEnv({
			LEGAL_COMPANY_NAME: " Acme GmbH ",
			LEGAL_CONTACT_EMAIL: "",
		});
		expect(
			renderLegalTemplate(
				"{{COMPANY_NAME}} / {{CONTACT_EMAIL}} / {{OTHER}}",
				config
			)
		).toBe("Acme GmbH / {{CONTACT_EMAIL}} / {{OTHER}}");
		expect(missingLegalPlaceholders(config)).toEqual([
			"JURISDICTION",
			"CONTACT_EMAIL",
			"EFFECTIVE_DATE",
		]);
	});

	test("banner outside production and while placeholders are unset", () => {
		const complete = {
			COMPANY_NAME: "Acme",
			CONTACT_EMAIL: "legal@acme.test",
			EFFECTIVE_DATE: "2026-11-01",
			JURISDICTION: "Germany",
		};
		expect(
			showLegalTemplateBanner({ config: complete, production: false })
		).toBe(true);
		expect(showLegalTemplateBanner({ config: {}, production: true })).toBe(
			true
		);
		expect(
			showLegalTemplateBanner({ config: complete, production: true })
		).toBe(false);
		expect(LEGAL_TEMPLATE_BANNER.toLowerCase()).toContain("counsel");
	});

	test("documents and versions", () => {
		expect(LEGAL_DOCUMENT_LIST.map((doc) => doc.path)).toEqual([
			"/legal/terms",
			"/legal/privacy",
			"/legal/acceptable-use",
			"/legal/refunds",
		]);
		expect(LegalVersionSchema.safeParse(LEGAL_VERSION).success).toBe(true);
		expect(LegalVersionSchema.safeParse("2026-10-24.2").success).toBe(true);
		expect(LegalVersionSchema.safeParse("v1").success).toBe(false);
	});

	test("sign-up consent is required and re-consent follows the version", () => {
		expect(
			SignUpConsentSchema.safeParse({
				acceptTerms: false,
				termsVersion: LEGAL_VERSION,
			}).success
		).toBe(false);
		expect(
			SignUpConsentSchema.safeParse({
				acceptTerms: true,
				termsVersion: LEGAL_VERSION,
			}).success
		).toBe(true);
		expect(needsConsent(LEGAL_VERSION)).toBe(false);
		expect(needsConsent("2020-01-01")).toBe(true);
		expect(needsConsent(null)).toBe(true);
		const at = new Date("2026-10-24T08:00:00Z");
		expect(
			consentStatus({ termsAcceptedAt: at, termsVersion: LEGAL_VERSION })
		).toEqual({
			currentVersion: LEGAL_VERSION,
			required: false,
			termsAcceptedAt: at.toISOString(),
			termsVersion: LEGAL_VERSION,
		});
		expect(
			consentStatus({ termsAcceptedAt: null, termsVersion: undefined }).required
		).toBe(true);
		// A version without an acceptance time is not an auditable consent.
		expect(
			consentStatus({ termsAcceptedAt: null, termsVersion: LEGAL_VERSION })
				.required
		).toBe(true);
	});
});

describe("v5 EULA and GSLT (B7, B10, H10)", () => {
	test("Minecraft games carry the EULA; EULA=TRUE only once accepted", () => {
		for (const game of GAME_LIST) {
			const minecraft = game.id.startsWith("minecraft");
			expect(gameRequiresEula(game)).toBe(minecraft);
			expect(game.env.EULA).toBeUndefined();
			expect(game.firstBootMinutes).toBeGreaterThan(0);
		}
		expect(MINECRAFT_EULA.url).toBe("https://aka.ms/MinecraftEULA");
		expect(
			resolveGameEnv(java, {}, { eulaAccepted: false, memoryMb: 2048 }).EULA
		).toBeUndefined();
		expect(
			resolveGameEnv(java, {}, { eulaAccepted: true, memoryMb: 2048 }).EULA
		).toBe("TRUE");
		// Pre-v5 callers (no flag) keep the old env.
		expect(resolveGameEnv(java, {}, { memoryMb: 2048 }).EULA).toBe("TRUE");
		expect(
			resolveGameEnv(GAMES.tf2, {}, { eulaAccepted: false, memoryMb: 2048 })
				.EULA
		).toBeUndefined();
	});

	test("eulaEnvAllowed: accepted, legacy, or a game without EULA", () => {
		expect(eulaEnvAllowed(java, { eulaAcceptedAt: null, legacy: false })).toBe(
			false
		);
		expect(eulaEnvAllowed(java, { eulaAcceptedAt: null, legacy: true })).toBe(
			true
		);
		expect(
			eulaEnvAllowed(java, { eulaAcceptedAt: new Date(), legacy: false })
		).toBe(true);
		expect(
			eulaEnvAllowed(GAMES.cs2, { eulaAcceptedAt: undefined, legacy: false })
		).toBe(true);
	});

	test("create input: acceptEula must be literally true", () => {
		const base = {
			gameId: "minecraft-java",
			location: "nbg1",
			name: "SMP",
			planId: "ember",
		};
		expect(CreateServerInputSchema.parse(base).acceptEula).toBeUndefined();
		expect(
			CreateServerInputSchema.parse({ ...base, acceptEula: true }).acceptEula
		).toBe(true);
		expect(
			CreateServerInputSchema.safeParse({ ...base, acceptEula: false }).success
		).toBe(false);
		const dto = serverDto({
			eula: {
				acceptedAt: null,
				acceptedBy: null,
				required: true,
				url: MINECRAFT_EULA.url,
			},
		});
		expect(dto.eula?.required).toBe(true);
	});

	test("CS2 warns without a GSLT", () => {
		expect(missingPublicPlayVariables(GAMES.cs2, {}).map((v) => v.key)).toEqual(
			["SRCDS_TOKEN"]
		);
		expect(
			missingPublicPlayVariables(GAMES.cs2, { SRCDS_TOKEN: "abc" })
		).toEqual([]);
		expect(missingPublicPlayVariables(GAMES.tf2, {})).toEqual([]);
	});
});

describe("v5 account deletion and export (H7)", () => {
	test("confirmation and grace period", () => {
		expect(deletionConfirmationMatches(" A@B.test ", "a@b.test")).toBe(true);
		expect(deletionConfirmationMatches("a@c.test", "a@b.test")).toBe(false);
		const requested = new Date("2026-10-24T00:00:00Z");
		expect(accountPurgeAt(requested).getTime() - requested.getTime()).toBe(
			ACCOUNT_DELETION_GRACE_DAYS * 86_400_000
		);
		expect(
			RequestAccountDeletionInputSchema.safeParse({ confirmEmail: "" }).success
		).toBe(false);
	});

	test("account DTO: v4 shape still parses, v5 fields are optional", () => {
		const v4 = {
			isAdmin: false,
			trial: {
				eligible: true,
				freeHoursRemaining: 12,
				freeHoursTotal: 12,
				reason: null,
				serverId: null,
			},
			user: { email: "a@b.test", emailVerified: true, id: "u1", name: "A" },
		};
		expect(AccountDtoSchema.safeParse(v4).success).toBe(true);
		const v5 = AccountDtoSchema.parse({
			...v4,
			consent: consentStatus({ termsAcceptedAt: null, termsVersion: null }),
			deletion: AccountDeletionStatusDtoSchema.parse({
				pendingServerTeardowns: 0,
				purgeAt: null,
				requestedAt: null,
				state: "none",
			}),
		});
		expect(v5.consent?.required).toBe(true);
	});

	test("export document", () => {
		const document = {
			account: {
				createdAt: "2026-01-01T00:00:00.000Z",
				email: "a@b.test",
				emailVerified: true,
				id: "u1",
				name: "A",
				termsAcceptedAt: null,
				termsVersion: null,
				timeZone: null,
			},
			activity: [
				{
					createdAt: "2026-01-01T00:00:00.000Z",
					id: "a1",
					message: "Created",
					metadata: {},
					serverId: "srv_1",
					type: "server.created",
					userId: "u1",
				},
			],
			apiKeys: [],
			billing: { customerId: null, subscriptions: [] },
			exportedAt: "2026-10-24T00:00:00.000Z",
			formatVersion: 1,
			memberships: [],
			notificationChannels: [],
			servers: [serverDto()],
			trial: {
				eligible: false,
				freeHoursRemaining: 0,
				freeHoursTotal: 12,
				reason: "hours_exhausted",
				serverId: null,
			},
		};
		expect(AccountExportDtoSchema.safeParse(document).success).toBe(true);
		// #222: says that older activity was left out; absent on an older API.
		const cut = { ...document, activityTruncated: true };
		expect(AccountExportDtoSchema.parse(cut).activityTruncated).toBe(true);
		// #237: the wallet, add-ons and SFTP access; absent on an older API.
		const credits = {
			autoTopUp: null,
			balanceCredits: 12.5,
			balanceReadAt: "2026-10-24T00:00:00.000Z",
			charges: [],
		};
		const billed = AccountExportDtoSchema.parse({
			...document,
			billing: { ...document.billing, addons: [], credits, unpaidInvoices: [] },
			sftp: null,
		});
		expect(billed.billing.credits).toEqual(credits);
	});
});
