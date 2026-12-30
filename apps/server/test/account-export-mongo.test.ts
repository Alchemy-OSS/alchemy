import { describe, expect, spyOn } from "bun:test";
import { AccountAddon } from "@alchemy/db/models/account-addon.model";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { AddonCredits } from "@alchemy/db/models/addon-credits.model";
import { CreditAutoTopUp } from "@alchemy/db/models/credit-auto-top-up.model";
import { CreditWallet } from "@alchemy/db/models/credit-wallet.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { PolarCustomerLink } from "@alchemy/db/models/polar-customer-link.model";
import { PrioritySupportAddon } from "@alchemy/db/models/priority-support-addon.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import { SftpCredential } from "@alchemy/db/models/sftp-credential.model";
import { UnpaidInvoice } from "@alchemy/db/models/unpaid-invoice.model";
import { ACCOUNT_EXPORT_ACTIVITY_MAX } from "@alchemy/shared/account-export";
import type { AccountExportDto } from "@alchemy/shared/api";

import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

const itMongo = registerMongoSuite({
	collections: ["user", "apikey"],
	models: [
		AccountAddon,
		ActivityLog,
		AddonCredits,
		CreditAutoTopUp,
		CreditWallet,
		GameServer,
		PolarCustomerLink,
		PrioritySupportAddon,
		ServerMember,
		SftpCredential,
		UnpaidInvoice,
	],
});

const END = "2027-01-01T00:00:00.000Z";
const MEMORY_END = "2027-01-02T00:00:00.000Z";
const SERVERS_END = "2027-01-03T00:00:00.000Z";
const STORAGE_END = "2027-01-04T00:00:00.000Z";

describe("what an account export holds (#221)", () => {
	itMongo("every subscription of a server with its own date", async () => {
		const t = createTestApp();
		const user = await createUser("exporter");
		await createGameServer(user.id, {
			billing: {
				currentPeriodEnd: new Date(END),
				staticIpSubscriptionId: "sub_ip",
				subscriptionId: "sub_plan",
			},
			planAddons: {
				closingSubscriptionIds: ["sub_closing"],
				memoryPeriodEnd: new Date(MEMORY_END),
				memorySubscriptionId: "sub_memory",
				serversPeriodEnd: new Date(SERVERS_END),
				serversSubscriptionId: "sub_servers",
			},
			planStorage: {
				periodEnd: new Date(STORAGE_END),
				subscriptionId: "sub_storage",
			},
		});
		// One without any add-on adds nothing.
		await createGameServer(user.id);

		const res = await t.request(user, "GET", "/api/account/export");
		expect(res.status).toBe(200);
		const { billing } = (await res.json()) as AccountExportDto;
		expect(
			billing.subscriptions.map(({ currentPeriodEnd, id }) => [
				id,
				currentPeriodEnd,
			])
		).toEqual([
			["sub_plan", END],
			["sub_ip", END],
			["sub_memory", MEMORY_END],
			["sub_servers", SERVERS_END],
			["sub_storage", STORAGE_END],
			["sub_closing", null],
		]);
	});

	itMongo("the wallet, add-ons, unpaid invoices and SFTP access", async () => {
		const t = createTestApp();
		const user = await createUser("wallet-exporter");
		const other = await createUser("wallet-other");
		const at = new Date(END);
		const charge = (id: string, amount: number) => ({
			amount,
			at,
			id,
			kind: "ai" as const,
			label: "Ask Alchemy",
			serverId: null,
		});
		await CreditWallet.create({
			_id: user.id,
			balanceMc: 12_500,
			recent: [charge("old", 1000), charge("new", 2500)],
			refreshedAt: at,
		});
		await CreditAutoTopUp.create({
			_id: user.id,
			consentAt: at,
			enabled: true,
			monthlyCapCents: 5000,
			packId: "pack-1000",
			thresholdCredits: 200,
		});
		await PrioritySupportAddon.create({
			addonId: "priority-support",
			payWith: "plan",
			since: at,
			userId: user.id,
		});
		await AddonCredits.create({
			accountId: user.id,
			addonId: "backup-storage",
			anchor: at,
			nextChargeAt: new Date(MEMORY_END),
			periodsCharged: 1,
			quantity: 3,
		});
		await AccountAddon.create({
			accountId: user.id,
			addonId: "priority-support",
			endedAt: at,
			meteredThrough: at,
			startedAt: at,
			status: "closed",
			units: 1,
		});
		for (const { id } of [user, other]) {
			await UnpaidInvoice.create({
				createdAt: at,
				orderId: `order_${id}`,
				reason: "past_due",
				subscriptionId: `sub_${id}`,
				userId: id,
			});
		}
		await SftpCredential.create({
			passwordHash: "never-in-the-export",
			sftpId: "sftpexporter",
			userId: user.id,
		});
		await PolarCustomerLink.create({
			accountId: user.id,
			customerId: "cus_linked_export",
		});

		const res = await t.request(user, "GET", "/api/account/export");
		expect(res.status).toBe(200);
		const text = await res.text();
		expect(text).not.toContain("never-in-the-export");
		const { billing, sftp } = JSON.parse(text) as AccountExportDto;
		expect(sftp?.sftpId).toBe("sftpexporter");
		expect(billing.customerId).toBe("cus_linked_export");
		expect(billing.credits).toMatchObject({
			autoTopUp: { consentAt: END, enabled: true, monthlyCapCents: 5000 },
			balanceCredits: 12.5,
			balanceReadAt: END,
		});
		expect(
			billing.credits?.charges.map(({ credits, id }) => [id, credits])
		).toEqual([
			["new", 2.5],
			["old", 1],
		]);
		expect(
			billing.addons?.map(({ addonId, endedAt, paidUntil, payWith }) => [
				addonId,
				payWith,
				paidUntil,
				endedAt,
			])
		).toEqual([
			["priority-support", "plan", null, null],
			["backup-storage", "credits", MEMORY_END, null],
			["priority-support", "usage", null, END],
		]);
		expect(billing.unpaidInvoices).toEqual([
			{
				createdAt: END,
				orderId: `order_${user.id}`,
				paidAt: null,
				subscriptionId: `sub_${user.id}`,
			},
		]);

		// An account without any of it exports nothing for them.
		const plain = await createUser("plain-exporter");
		const empty = (await (
			await t.request(plain, "GET", "/api/account/export")
		).json()) as AccountExportDto;
		expect(empty.sftp).toBeNull();
		expect(empty.billing).toEqual({
			addons: [],
			credits: null,
			customerId: null,
			subscriptions: [],
			unpaidInvoices: [],
		});
	});

	itMongo("fails when the API keys cannot be read", async () => {
		const t = createTestApp();
		const user = await createUser("unread-keys");
		const keys = spyOn(t.deps.apiKeys, "list").mockImplementationOnce(() =>
			Promise.reject(new Error("mongo blip"))
		);
		try {
			const res = await t.request(user, "GET", "/api/account/export");
			expect(res.status).toBe(500);
		} finally {
			keys.mockRestore();
		}
		const again = await t.request(user, "GET", "/api/account/export");
		expect(again.status).toBe(200);
	});
});

describe("an export with more activity than it can hold (#222)", () => {
	itMongo("keeps the newest and says that it left some out", async () => {
		const t = createTestApp();
		const user = await createUser("busy-exporter");
		const newest = Date.now();
		const entry = (index: number) => ({
			createdAt: new Date(newest - index * 1000),
			message: `entry ${index}`,
			metadata: {},
			serverId: null,
			type: "account.sign_in",
			userId: user.id,
		});
		const load = async () => {
			const res = await t.request(user, "GET", "/api/account/export");
			expect(res.status).toBe(200);
			return (await res.json()) as AccountExportDto;
		};
		await ActivityLog.insertMany(
			Array.from({ length: ACCOUNT_EXPORT_ACTIVITY_MAX }, (_, i) => entry(i))
		);
		const full = await load();
		expect(full.activity).toHaveLength(ACCOUNT_EXPORT_ACTIVITY_MAX);
		expect(full.activityTruncated).toBe(false);

		await ActivityLog.create(entry(ACCOUNT_EXPORT_ACTIVITY_MAX));
		const cut = await load();
		expect(cut.activity).toHaveLength(ACCOUNT_EXPORT_ACTIVITY_MAX);
		expect(cut.activity[0]?.message).toBe("entry 0");
		expect(cut.activity.at(-1)?.message).toBe(
			`entry ${ACCOUNT_EXPORT_ACTIVITY_MAX - 1}`
		);
		expect(cut.activityTruncated).toBe(true);
	});
});
