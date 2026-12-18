import type { SourceCatalogEntry } from "./source-mod-catalog";

/**
 * The entries of the SourceMod catalog (see `./source-mod-catalog`). Every
 * name, size and sha256 below was read from the release on GitHub and
 * checked against the downloaded file on 19 Dec 2026.
 */
export const SOURCE_MOD_CATALOG: readonly SourceCatalogEntry[] = [
	{
		description:
			"Lets plugins talk to websites (HTTP and JSON). Many plugins that report to a site need it.",
		download: {
			archive: {
				name: "sm-ripext-1.3.2-linux.zip",
				sha256:
					"c3afa6173b2d5210110e139b00cfb03f04c5615f44840d83be46aa60fc497624",
				size: 4_740_141,
			},
			kind: "archive",
		},
		framework: "sourcemod",
		games: null,
		homepage: "https://github.com/ErikMinekus/sm-ripext",
		id: "sm-ripext",
		kind: "extension",
		licence: "GPL-3.0",
		name: "REST in Pawn",
		repo: "ErikMinekus/sm-ripext",
		requires: [],
		tag: "1.3.2",
		version: "1.3.2",
	},
	{
		description:
			"Gives plugins Steam's game server functions, including web requests through Steam. The logs.tf uploader and many other plugins need it.",
		download: {
			archive: {
				name: "package-lin.tgz",
				sha256:
					"6679e6dfd19d4c78a71d224ff3f7d72d9becbc256082ed4bce85cbaa1e012713",
				size: 266_568,
			},
			kind: "archive",
		},
		framework: "sourcemod",
		games: null,
		homepage: "https://github.com/KyleSanderson/SteamWorks",
		id: "steamworks",
		kind: "extension",
		licence: "GPL-3.0",
		name: "SteamWorks",
		repo: "KyleSanderson/SteamWorks",
		requires: [],
		tag: "1.2.3c",
		version: "1.2.3c",
	},
	{
		description:
			"Lets plugins patch the game's code in memory and keep their own memory blocks. Plugins such as Mann vs. Mann need it.",
		download: {
			archive: {
				name: "package.tar.gz",
				sha256:
					"62c7fe5b0c48f442e0cbefcb25eaf270859590f01e5a03a2ee195c9a7c198931",
				size: 204_100,
			},
			kind: "archive",
		},
		framework: "sourcemod",
		games: null,
		homepage: "https://github.com/nosoop/SMExt-SourceScramble",
		id: "sourcescramble",
		kind: "extension",
		licence: "GPL-3.0",
		name: "Source Scramble",
		repo: "nosoop/SMExt-SourceScramble",
		requires: [],
		tag: "0.8.2.5",
		version: "0.8.2.5",
	},
	{
		description:
			"Lets other plugins read and change the attributes of players and their weapons. Many TF2 plugins need it.",
		download: {
			files: [
				{
					dir: "plugins",
					name: "tf2attributes.smx",
					sha256:
						"4f0ceeaf8318c493a7430c3f8c707f5b98d6dfe931c3734262d1b2ffb88d1b4d",
					size: 17_213,
				},
				{
					dir: "gamedata",
					name: "tf2.attributes.txt",
					sha256:
						"be6c3c62b2bda83da2c33ecde00a111572591d3386fe51e59c7f2283078dda22",
					size: 9038,
				},
			],
			kind: "files",
		},
		framework: "sourcemod",
		games: ["tf2"],
		homepage: "https://github.com/FlaminSarge/tf2attributes",
		id: "tf2attributes",
		kind: "library",
		licence: null,
		name: "TF2Attributes",
		repo: "FlaminSarge/tf2attributes",
		requires: [],
		tag: "v1.7.5.1",
		version: "1.7.5.1",
	},
	{
		description:
			"Lets other plugins look up items in the game's item schema: names, slots, qualities and attributes.",
		download: {
			files: [
				{
					dir: "plugins",
					name: "tf_econ_data.smx",
					sha256:
						"80fc257d32165fd14fa71cb8616a66dcf2e233a0ee0155e78bc36be85180ca67",
					size: 19_842,
				},
				{
					dir: "gamedata",
					name: "tf2.econ_data.txt",
					sha256:
						"cdeb0421fa235e208d9df394f147e559a32e684345e9b0a70a8f71906eec7abe",
					size: 10_725,
				},
			],
			kind: "files",
		},
		framework: "sourcemod",
		games: ["tf2"],
		homepage: "https://github.com/nosoop/SM-TFEconData",
		id: "tf-econ-data",
		kind: "library",
		licence: "GPL-3.0",
		name: "TF2 Econ Data",
		repo: "nosoop/SM-TFEconData",
		requires: [],
		tag: "0.19.1.10",
		version: "0.19.1.10",
	},
	{
		description:
			"Gives other plugins TF2 player and weapon functions that SourceMod lacks, such as a player's maximum health and a weapon's slot.",
		download: {
			files: [
				{
					dir: "plugins",
					name: "tf2utils.smx",
					sha256:
						"5e5245674c987ba4493bf0b56b8a5cf857671c70431d6368152e8c5a0fd9c0e8",
					size: 20_175,
				},
				{
					dir: "gamedata",
					name: "tf2.utils.nosoop.txt",
					sha256:
						"2b25355214dde7aec76d349e65daf6feb14ab165ba3855f4fa8f5b720d796ebb",
					size: 9813,
				},
			],
			kind: "files",
		},
		framework: "sourcemod",
		games: ["tf2"],
		homepage: "https://github.com/nosoop/SM-TFUtils",
		id: "tf2utils",
		kind: "library",
		licence: "GPL-3.0",
		name: "TF2 Utils",
		repo: "nosoop/SM-TFUtils",
		requires: [],
		tag: "1.5.1.2",
		version: "1.5.1.2",
	},
	{
		description:
			"Bug fixes and game tweaks that competitive leagues ask for. They stay off until a league config turns them on.",
		download: {
			archive: {
				name: "tf2-comp-fixes.zip",
				sha256:
					"d182e1c80cefd8112ea6238a7b297934e54ce5bbd106ebb75c7bf97082ced401",
				size: 71_464,
			},
			kind: "archive",
		},
		framework: "sourcemod",
		games: ["tf2"],
		homepage: "https://github.com/ldesgoui/tf2-comp-fixes",
		id: "tf2-comp-fixes",
		kind: "plugin",
		licence: "GPL-3.0",
		name: "TF2 Competitive Fixes",
		repo: "ldesgoui/tf2-comp-fixes",
		requires: [],
		tag: "v1.18.3",
		version: "1.18.3",
	},
	{
		description:
			"Deathmatch for warm-ups and practice: instant respawn, spawn points on competitive maps and health back after a kill.",
		download: {
			archive: {
				name: "soap.zip",
				sha256:
					"920c9e38b29229dcab9da185787498490bb1d762fe3c4fcb2b17a6e068859e74",
				size: 290_099,
			},
			kind: "archive",
		},
		framework: "sourcemod",
		games: ["tf2"],
		homepage: "https://github.com/sapphonie/SOAP-TF2DM",
		id: "soap-tf2dm",
		kind: "plugin",
		licence: null,
		name: "SOAP Deathmatch",
		repo: "sapphonie/SOAP-TF2DM",
		requires: [],
		tag: "v4.5.0",
		version: "4.5.0",
	},
	{
		description:
			"RGL league configs and whitelists with the league's plugins: competitive fixes, pause, match timer, SrcTV+ and an updater that keeps them current.",
		download: {
			archive: {
				name: "server-resources-updater.zip",
				sha256:
					"e2b8338a3674ffe56cec5893dc87a2700e8cc4afec0921c61a2a658a8a03897d",
				size: 892_200,
			},
			kind: "archive",
		},
		framework: "sourcemod",
		games: ["tf2"],
		homepage: "https://github.com/RGLgg/server-resources-updater",
		id: "rgl-server-resources",
		kind: "plugin",
		licence: "GPL-3.0",
		name: "RGL server resources",
		repo: "RGLgg/server-resources-updater",
		requires: [],
		tag: "v390",
		version: "390",
	},
	{
		description: "ETF2L league configs and whitelists for 6v6 and Highlander.",
		download: {
			archive: {
				name: "etf2l_configs.zip",
				sha256:
					"64ed692a712e4b9234e322bc1e93d18ae8db30245f752997090411c7cb06f706",
				size: 123_806,
			},
			kind: "archive",
		},
		framework: "sourcemod",
		games: ["tf2"],
		homepage: "https://github.com/ETF2L/gameserver-configs",
		id: "etf2l-configs",
		kind: "configs",
		licence: null,
		name: "ETF2L configs",
		repo: "ETF2L/gameserver-configs",
		requires: [],
		tag: "1.0.30",
		version: "1.0.30",
	},
	{
		description:
			"F2's plugins for competitive matches: logs.tf uploads (set logstf_apikey), medic and supplemental stats, pause messages, class limit warnings and SourceTV recording.",
		download: {
			archive: {
				name: "f2-sourcemod-plugins.zip",
				sha256:
					"cb7693d185fe6cc2cadc1a67d83f335224b94cd568532d9522fa81f83d5fb37e",
				size: 234_435,
			},
			kind: "archive",
		},
		framework: "sourcemod",
		games: ["tf2"],
		homepage: "https://github.com/F2/F2s-sourcemod-plugins",
		id: "f2-plugins",
		kind: "plugin",
		licence: null,
		name: "F2's competitive plugins",
		repo: "F2/F2s-sourcemod-plugins",
		requires: ["steamworks"],
		tag: "20261204-1796383248795",
		version: "2026-12-04",
	},
	{
		description:
			"Server-side anti-cheat that detects and can ban aimbots, silent aim, bunny hop scripts, fake view angles, backtracking and server crash exploits. Settings are in cfg/sourcemod/stac.cfg after the first start.",
		download: {
			archive: {
				name: "stac.zip",
				sha256:
					"470752bd23d3df010eabd7bc4783ebc3c2dac02969e748ef5cbe65e1f911c7b5",
				size: 7_586_645,
			},
			kind: "archive",
		},
		framework: "sourcemod",
		games: ["tf2"],
		homepage: "https://github.com/sapphonie/StAC-tf2",
		id: "stac",
		kind: "plugin",
		licence: "GPL-3.0",
		name: "Steph's AntiCheat (StAC)",
		repo: "sapphonie/StAC-tf2",
		requires: [],
		tag: "v6.4.0",
		version: "6.4.0",
	},
	{
		description:
			"Brings Mann vs. Machine upgrades and mechanics to the other game modes: players earn credits and buy upgrades at the upgrade station.",
		download: {
			archive: {
				name: "MannVsMann.zip",
				sha256:
					"b8a155cb81dcea99affa69858e9d4864aa59e312d353dc5bdf435d0415b69481",
				size: 1_411_729,
			},
			kind: "archive",
		},
		framework: "sourcemod",
		games: ["tf2"],
		homepage: "https://github.com/Mikusch/MannVsMann",
		id: "mannvsmann",
		kind: "plugin",
		licence: "GPL-3.0",
		name: "Mann vs. Mann",
		repo: "Mikusch/MannVsMann",
		requires: ["tf2attributes", "sourcescramble"],
		tag: "1.22.6",
		version: "1.22.6",
	},
	{
		description:
			"Driveable vehicles. Admins spawn them with sm_vehicle; the vehicles on offer are listed in configs/vehicles/vehicles.cfg.",
		download: {
			archive: {
				name: "source-vehicles.zip",
				sha256:
					"fd9d3b464882e73f6034049a3c9b6d2e63058e357b89e67a607d343e1f60c74b",
				size: 47_371,
			},
			kind: "archive",
		},
		framework: "sourcemod",
		games: ["tf2"],
		homepage: "https://github.com/Mikusch/source-vehicles",
		id: "source-vehicles",
		kind: "plugin",
		licence: "GPL-3.0",
		name: "Source Vehicles",
		repo: "Mikusch/source-vehicles",
		requires: [],
		tag: "2.4.3",
		version: "2.4.3",
	},
	{
		description:
			"Freak Fortress 2: one player fights the whole other team as a boss. A base for custom bosses and the next generation of Vs. Saxton Hale.",
		download: {
			archive: {
				name: "New-Install-Package-1.3.319.zip",
				sha256:
					"08ce8ab9d53809f1f5d7b8fb899d73ee1e481973f690bf03bdfbe5eeeccc48a4",
				size: 32_060_098,
			},
			kind: "archive",
		},
		framework: "sourcemod",
		games: ["tf2"],
		homepage: "https://github.com/Batfoxkid/Freak-Fortress-2-Rewrite",
		id: "ff2-rewrite",
		kind: "plugin",
		licence: "GPL-3.0",
		name: "Freak Fortress 2: Rewrite",
		repo: "Batfoxkid/Freak-Fortress-2-Rewrite",
		requires: [],
		tag: "1.3.319",
		version: "1.3.319",
	},
];
