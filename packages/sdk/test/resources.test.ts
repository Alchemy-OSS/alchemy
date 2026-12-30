import { describe, expect, test } from "bun:test";
import type { Alchemy, Schemas } from "../src/index";
import { client, json } from "./fake-fetch";

const BASE = "https://api.test";
const SERVER = `${BASE}/api/servers/s1`;

interface Case {
	/** The JSON body the client sends; null for none. */
	body: unknown;
	call: (sdk: Alchemy) => Promise<unknown>;
	method: string;
	name: string;
	/** The API's answer. */
	reply: unknown;
	/** What the method returns; the answer itself when left out. */
	result?: unknown;
	url: string;
}

const server = { id: "s1", name: "Lobby", status: "active" };
const settings = { patterns: ["logs/old"], presets: ["logs"] };
const admins: Schemas["SourceAdminsResponse"] = {
	admins: [
		{
			flags: "",
			immunity: 0,
			name: "Ada",
			role: "admin",
			steamId64: "76561197960287930",
		},
	],
	path: "tf/addons/sourcemod/configs/admins_simple.ini",
	unmanaged: 1,
};

const CASES: Case[] = [
	{
		body: null,
		call: (sdk) => sdk.worlds.list("s1", { sizes: true }),
		method: "GET",
		name: "worlds.list with sizes",
		reply: { worlds: [] },
		url: `${SERVER}/worlds?sizes=true`,
	},
	{
		body: null,
		call: (sdk) => sdk.servers.enableAddon("s1", "static-ip"),
		method: "POST",
		name: "servers.enableAddon",
		reply: server,
		url: `${SERVER}/addons/static-ip`,
	},
	{
		body: null,
		call: (sdk) => sdk.servers.disableAddon("s1", "static-ip"),
		method: "DELETE",
		name: "servers.disableAddon",
		reply: server,
		url: `${SERVER}/addons/static-ip`,
	},
	{
		body: null,
		call: (sdk) => sdk.backups.exclude("s1"),
		method: "GET",
		name: "backups.exclude",
		reply: { settings },
		result: settings,
		url: `${SERVER}/backups/exclude`,
	},
	{
		body: { patterns: ["logs/old/"], presets: ["logs"] },
		call: (sdk) =>
			sdk.backups.setExclude("s1", {
				patterns: ["logs/old/"],
				presets: ["logs"],
			}),
		method: "PUT",
		name: "backups.setExclude",
		reply: { settings },
		result: settings,
		url: `${SERVER}/backups/exclude`,
	},
	{
		body: null,
		call: (sdk) => sdk.sourceMods.get("s1"),
		method: "GET",
		name: "sourceMods.get",
		reply: {
			catalog: [],
			framework: null,
			plugins: [],
			reason: "Plugins are available for Team Fortress 2",
			target: null,
		},
		url: `${SERVER}/source-mods`,
	},
	{
		body: null,
		call: (sdk) => sdk.sourceMods.installFramework("s1"),
		method: "POST",
		name: "sourceMods.installFramework",
		reply: {
			notes: [],
			packages: [{ id: "sourcemod", name: "SourceMod", version: "1.12.0" }],
			restartRequired: true,
		},
		url: `${SERVER}/source-mods/framework/install`,
	},
	{
		body: null,
		call: (sdk) => sdk.sourceMods.removeFramework("s1"),
		method: "POST",
		name: "sourceMods.removeFramework",
		reply: { ok: true },
		url: `${SERVER}/source-mods/framework/remove`,
	},
	{
		body: { catalogId: "rgl-server-resources" },
		call: (sdk) => sdk.sourceMods.install("s1", "rgl-server-resources"),
		method: "POST",
		name: "sourceMods.install",
		reply: {
			catalogId: "rgl-server-resources",
			files: 3,
			kept: ["cfg/rgl.cfg"],
			name: "RGL server resources",
			restartRequired: false,
			skipped: [],
			version: "2.1.0",
		},
		url: `${SERVER}/source-mods/catalog/install`,
	},
	{
		body: { catalogId: "rgl-server-resources" },
		call: (sdk) => sdk.sourceMods.remove("s1", "rgl-server-resources"),
		method: "POST",
		name: "sourceMods.remove",
		reply: { ok: true },
		url: `${SERVER}/source-mods/catalog/remove`,
	},
	{
		body: { disabled: true, name: "funcommands.smx" },
		call: (sdk) => sdk.sourceMods.togglePlugin("s1", "funcommands.smx", true),
		method: "POST",
		name: "sourceMods.togglePlugin",
		reply: { ok: true },
		url: `${SERVER}/source-mods/plugins/toggle`,
	},
	{
		body: { name: "funcommands.smx" },
		call: (sdk) => sdk.sourceMods.removePlugin("s1", "funcommands.smx"),
		method: "POST",
		name: "sourceMods.removePlugin",
		reply: { ok: true },
		url: `${SERVER}/source-mods/plugins/remove`,
	},
	{
		body: null,
		call: (sdk) => sdk.sourceMods.refreshPlugins("s1"),
		method: "POST",
		name: "sourceMods.refreshPlugins",
		reply: { refreshed: true },
		result: true,
		url: `${SERVER}/source-mods/plugins/refresh`,
	},
	{
		body: null,
		call: (sdk) => sdk.sourceMods.admins("s1"),
		method: "GET",
		name: "sourceMods.admins",
		reply: admins,
		url: `${SERVER}/source-mods/admins`,
	},
	{
		body: { admins: admins.admins },
		call: (sdk) => sdk.sourceMods.saveAdmins("s1", admins.admins),
		method: "PUT",
		name: "sourceMods.saveAdmins",
		reply: { ...admins, reloaded: true },
		url: `${SERVER}/source-mods/admins`,
	},
];

describe("resource methods", () => {
	for (const item of CASES) {
		test(`${item.name} calls ${item.method} ${item.url.slice(BASE.length)}`, async () => {
			const { calls, client: sdk } = client([json(item.reply)]);
			const result = await item.call(sdk);
			expect(calls).toHaveLength(1);
			expect(calls[0]?.method).toBe(item.method);
			expect(calls[0]?.url).toBe(item.url);
			expect(calls[0]?.body).toBe(
				item.body === null ? null : JSON.stringify(item.body)
			);
			expect(result).toEqual(
				"result" in item ? item.result : (item.reply as object)
			);
		});
	}

	test("an add-on behind a checkout rejects with the checkout link", async () => {
		const { client: sdk } = client([
			json(
				{
					error: {
						code: "checkout_required",
						details: { checkoutUrl: "https://pay.test/c/1" },
						message: "Complete the checkout to add the Static IP",
					},
				},
				{ status: 402 }
			),
		]);
		const error = await sdk.servers
			.enableAddon("s1", "static-ip")
			.catch((e: unknown) => e);
		expect(error).toMatchObject({
			code: "checkout_required",
			details: { checkoutUrl: "https://pay.test/c/1" },
			status: 402,
		});
	});
});
