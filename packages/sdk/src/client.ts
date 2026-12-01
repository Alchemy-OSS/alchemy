import { Routes } from "./generated/routes";
import { type AlchemyOptions, HttpClient } from "./http";
import { Account } from "./resources/account";
import { Backups } from "./resources/backups";
import { Datapacks } from "./resources/datapacks";
import { Domains } from "./resources/domains";
import { Files } from "./resources/files";
import { Members } from "./resources/members";
import { Mods } from "./resources/mods";
import { Notifications } from "./resources/notifications";
import { Platform } from "./resources/platform";
import { Players } from "./resources/players";
import { Schedules } from "./resources/schedules";
import { Servers } from "./resources/servers";
import { SourceMods } from "./resources/source-mods";
import { Worlds } from "./resources/worlds";

/**
 * Client of the Alchemy API.
 *
 * ```ts
 * import { Alchemy } from "@amajorai/alchemy-sdk";
 *
 * // Reads ALCHEMY_API_URL (the address of your API) and ALCHEMY_API_KEY.
 * const client = new Alchemy();
 * for (const server of await client.servers.list()) {
 *   console.log(server.name, server.status, server.connectAddress);
 * }
 * ```
 *
 * Create the key in the panel under Account, API keys. A key can never do
 * more than its scope, and never more than you can do yourself.
 */
export class Alchemy extends HttpClient {
	readonly account: Account;
	readonly backups: Backups;
	/** Minecraft Java datapacks of the active world. */
	readonly datapacks: Datapacks;
	readonly domains: Domains;
	readonly files: Files;
	readonly members: Members;
	readonly mods: Mods;
	readonly notifications: Notifications;
	/** Catalog, stock and status: routes that need no key. */
	readonly platform: Platform;
	readonly players: Players;
	/**
	 * One method per route an API key may call, generated from the API
	 * contract and named like the MCP tools (`routes.installModpack`).
	 */
	readonly routes: Routes;
	readonly schedules: Schedules;
	readonly servers: Servers;
	/** SourceMod and CounterStrikeSharp plugins of the Source games. */
	readonly sourceMods: SourceMods;
	readonly worlds: Worlds;

	constructor(options: AlchemyOptions = {}) {
		super(options);
		this.account = new Account(this);
		this.backups = new Backups(this);
		this.datapacks = new Datapacks(this);
		this.domains = new Domains(this);
		this.files = new Files(this);
		this.members = new Members(this);
		this.mods = new Mods(this);
		this.notifications = new Notifications(this);
		this.platform = new Platform(this);
		this.players = new Players(this);
		this.routes = new Routes(this);
		this.schedules = new Schedules(this);
		this.servers = new Servers(this);
		this.sourceMods = new SourceMods(this);
		this.worlds = new Worlds(this);
	}
}
