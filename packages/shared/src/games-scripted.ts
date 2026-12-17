import { z } from "zod";

import { onTerminal } from "./game-command";
import {
	SOURCE_QUICK_COMMANDS,
	TF2_QUICK_COMMANDS,
} from "./game-quick-commands";
import type { GameDefinition, GameVariable } from "./games";
import { SOURCE_REGION_FIELDS } from "./source-regions";

/**
 * The games that bring a start script of their own: Team Fortress 2
 * Classified (the Steam release of Team Fortress 2 Classic), Pre-Fortress 2
 * and DDraceNetwork.
 *
 * No template runs them: Classified needs its own Steam app and the Team
 * Fortress 2 server, Pre-Fortress 2 the Source SDK 2013 server and the
 * archive of the mod team, DDraceNetwork the archive of its own site. They
 * run in the Team Fortress 2 image, which has SteamCMD, the libraries they
 * need and a terminal, with the script as the container's command. Like the
 * template games they are of the community tier.
 *
 * Like `games-more.ts`, this file imports only types from `./games`.
 */

/** Never reorder or remove ids; new games are appended. */
export const ScriptedGameIdSchema = z.enum(["tf2c", "pf2", "ddnet"]);
export type ScriptedGameId = z.infer<typeof ScriptedGameIdSchema>;

/** The folder the image keeps the server in (`STEAMAPPDIR`). */
const DATA_PATH = "/home/steam/tf-dedicated";

/**
 * A bash script as the command of the container, on a terminal (see
 * {@link onTerminal}; without one these servers read no command). An
 * argument holds at most 255 characters, so every line is one of its own.
 */
function scriptOnTerminal(lines: readonly string[]): string[] {
	const [script = "", flags = "", , ...rest] = onTerminal("");
	return [
		"bash",
		"-c",
		// The lines become the function `game`, which the terminal runs.
		`eval "$(printf '%s\\n' 'game() {' "$@" '}')"; export -f game; export SHELL=/bin/bash; exec ${script} ${flags} game ${rest.join(" ")}`,
		"start",
		...lines,
	];
}

/**
 * Installs or updates a Steam app in the folder `$1` of the server. The
 * other words go to app_update one by one, so a `-beta` branch applies.
 */
const STEAM_GET =
	'get() { d=$1; shift; bash "$STEAMCMDDIR/steamcmd.sh" +@sSteamCmdForcePlatformBitness 64 +force_install_dir "$STEAMAPPDIR/$d" +login anonymous +app_update "$@" +quit; }';

/** The settings both servers start with. An empty token means no login. */
const SETTINGS = [
	'set -- +map "$SRCDS_STARTMAP" +maxplayers "$SRCDS_MAXPLAYERS" +hostname "$SRCDS_HOSTNAME" +sv_region "$SRCDS_REGION"',
	'set -- "$@" +rcon_password "$SRCDS_RCONPW" +sv_password "$SRCDS_PW"',
] as const;

const MAP_FIELDS = {
	key: "SRCDS_STARTMAP",
	label: "Start map",
	pattern: "^[A-Za-z0-9_]{1,64}$",
	patternMessage: "Use only letters, digits and _",
	requiresRestart: true,
	type: "string",
	userEditable: true,
} as const;

function variables(serverName: string, startMap: string): GameVariable[] {
	return [
		{
			default: serverName,
			key: "SRCDS_HOSTNAME",
			label: "Server name",
			requiresRestart: true,
			role: "server-name",
			type: "string",
			userEditable: true,
		},
		{ ...MAP_FIELDS, default: startMap },
		{
			default: "24",
			integer: true,
			key: "SRCDS_MAXPLAYERS",
			label: "Max players",
			max: 32,
			min: 1,
			requiresRestart: true,
			role: "max-players",
			type: "number",
			userEditable: true,
		},
		{
			default: "255",
			key: "SRCDS_REGION",
			requiresRestart: true,
			userEditable: true,
			...SOURCE_REGION_FIELDS,
		},
		{
			default: "",
			generate: "random32",
			key: "SRCDS_RCONPW",
			label: "RCON password",
			requiresRestart: true,
			role: "rcon-password",
			type: "secret",
			userEditable: true,
		},
		{
			default: "",
			// The image has its own default, "changeme".
			forceEmpty: true,
			key: "SRCDS_PW",
			label: "Join password",
			requiresRestart: true,
			type: "secret",
			userEditable: true,
		},
	];
}

const PORTS: GameDefinition["ports"] = [
	{ name: "game", port: 27_015, protocol: "udp", public: true },
	{ name: "rcon", port: 27_015, protocol: "tcp", public: false },
];

const IMAGE = {
	dataMountPath: DATA_PATH,
	fileOwner: "1000:1000",
	image:
		"cm2network/tf2@sha256:39c03ecbee022350a13aec49c7948263c00b5a0d5874b72faf0f4193de863e7b",
	imageTag: "cm2network/tf2:latest",
} as const;

/**
 * Pre-Fortress 2, pinned. The two parts are the release on the mod team's
 * GitHub; together they are the file pf2_<version>.7z of dl.prefortress.com,
 * which publishes this SHA-256. A new version is installed over the old one,
 * so the server's own files stay.
 */
const PF2 = {
	sha256: "2ffaf27e43c429feba345a90f2a0bb0c154c067cd79c7c0373af9511135e06e3",
	version: "0.7.6",
} as const;

/** 7-Zip of Debian 12, the system of the image (package 7zip 26.01, pinned). */
const SEVEN_ZIP = {
	sha256: "3b182c7983e5261cf003b6d778852fd1fb5274d5fd5d36287a3537c70a5c84b3",
	url: "https://snapshot.debian.org/file/61436c9ca41ec977a3988de2d1055ef8917beb2c",
} as const;

/** Gets 7-Zip into the folder `7z`. In the server's folder: /tmp runs no programs. */
const GET_SEVEN_ZIP = [
	`get7z() { curl -fsSL --retry 5 -o 7z.deb ${SEVEN_ZIP.url} &&`,
	`echo "${SEVEN_ZIP.sha256}  7z.deb" | sha256sum -c && dpkg-deb -x 7z.deb 7z; }`,
] as const;

/** DDraceNetwork, pinned: the Linux archive of ddnet.org and its SHA-256. */
const DDNET = {
	sha256: "dfabbc1f37a00eb5f75e081c5338f8da96e00019c0f7caf6106c657418b37497",
	version: "20.2",
} as const;

/** The file the server reads after its own settings; an update keeps it. */
const DDNET_CONFIG = "myServerconfig.cfg";

function textVariable(
	variable: Pick<GameVariable, "default" | "key" | "label"> &
		Partial<GameVariable>
): GameVariable {
	return {
		requiresRestart: true,
		type: "string",
		userEditable: true,
		...variable,
	};
}

export const SCRIPTED_GAMES: Record<ScriptedGameId, GameDefinition> = {
	ddnet: {
		...IMAGE,
		command: [
			"bash",
			"-c",
			// The lines are one script.
			'eval "$(printf "%s\\n" "$@")"',
			"start",
			`cd "$STEAMAPPDIR"; export HOME="$PWD"; V=${DDNET.version}; F=DDNet-$V-linux_x86_64.tar.xz`,
			...GET_SEVEN_ZIP,
			'install() { echo "Downloading DDNet $V"; get7z && curl -fsSL --retry 5 -O https://ddnet.org/downloads/$F &&',
			`echo "${DDNET.sha256}  $F" | sha256sum -c &&`,
			'7z/usr/bin/7zz x -so -bd -mmt=1 $F | tar x --strip-components=1 && touch ".ddnet-$V"; R=$?; rm -rf $F 7z 7z.deb; return $R; }',
			'[ -e ".ddnet-$V" ] || install || exit 1',
			// The default settings allow cheats and write a second log that only grows.
			`[ -e ${DDNET_CONFIG} ] || printf '%s\\n' '# Your settings. The startup settings of the panel win.' 'sv_test_cmds 0' 'logfile ""' > ${DDNET_CONFIG}`,
			// The server reads commands from a pipe of its own, not from stdin.
			"rm -f console; exec 3<&0; { until [ -p console ]; do sleep 1; done; cat <&3 > console; } & exec 3<&-",
			`q() { printf '%s "%s"' "$1" "$(printf %s "$2" | tr -d '"\\\\')"; }`,
			'set -- "$(q sv_name "$DDNET_NAME")" "$(q sv_map "$DDNET_MAP")" "$(q password "$DDNET_PASSWORD")" "$(q sv_rcon_password "$DDNET_RCON_PASSWORD")"',
			'exec ./DDNet-Server "$@" "sv_max_clients $DDNET_MAX_PLAYERS" "sv_register $DDNET_PUBLIC" "sv_port 27015" "sv_input_fifo console"',
		],
		configFiles: [{ label: "Server settings", path: DDNET_CONFIG }],
		consoleInput: true,
		description:
			"The free cooperative platform racer built on Teeworlds: hook, swing and drag your team through the maps.",
		docsUrl: "https://ddnet.org/settingscommands/",
		env: {},
		family: "generic",
		firstBootMinutes: 5,
		id: "ddnet",
		installSizeGb: 1,
		joinHint:
			"In DDNet, open the server browser and enter this address in the server address field, or search for the server name.",
		minMemoryMb: 512,
		name: "DDraceNetwork",
		// The port of the Source games, so it shares their firewall.
		ports: [{ name: "game", port: 27_015, protocol: "udp", public: true }],
		query: "none",
		quickCommands: [
			{ command: "status", label: "Status" },
			{ argPlaceholder: "message", command: "say {arg}", label: "Say" },
			{
				argPlaceholder: "map name",
				command: "change_map {arg}",
				label: "Change map",
			},
			{ argPlaceholder: "client id", command: "kick {arg}", label: "Kick" },
		],
		recommendedPlan: "spark",
		shortName: "DDNet",
		startedPattern: "server name is",
		steamAppId: 412_220,
		stopCommand: "shutdown",
		tier: "community",
		variables: [
			textVariable({
				default: "Alchemy DDNet",
				key: "DDNET_NAME",
				label: "Server name",
				role: "server-name",
			}),
			textVariable({
				default: "Tutorial",
				key: "DDNET_MAP",
				label: "Start map",
				pattern: "^[A-Za-z0-9_. -]{1,64}$",
				patternMessage: "Use only letters, digits, spaces, dots, _ and -",
			}),
			textVariable({
				default: "32",
				integer: true,
				key: "DDNET_MAX_PLAYERS",
				label: "Max players",
				max: 128,
				min: 1,
				role: "max-players",
				type: "number",
			}),
			textVariable({
				default: "true",
				description: "Shows the server in the server browser of the game.",
				envValues: { false: "0", true: "1" },
				key: "DDNET_PUBLIC",
				label: "List in the server browser",
				type: "boolean",
			}),
			textVariable({
				default: "",
				key: "DDNET_PASSWORD",
				label: "Join password",
				type: "secret",
			}),
			textVariable({
				default: "",
				description: "For admins: press F2 in the game and enter it.",
				generate: "random32",
				key: "DDNET_RCON_PASSWORD",
				label: "Admin password",
				type: "secret",
			}),
		],
		wakeOnConnect: false,
	},
	pf2: {
		...IMAGE,
		command: scriptOnTerminal([
			STEAM_GET,
			// The branch the mod is built for; the default one does not load it.
			`cd "$STEAMAPPDIR"; get . 244310 -beta previous2021; V=${PF2.version}; U=https://github.com/Pre-Fortress-2/pf2/releases/download/$V/pf2_$V.7z`,
			...GET_SEVEN_ZIP,
			'install() { echo "Downloading Pre-Fortress 2 $V"; get7z && curl -fsSL --retry 5 $U.001 $U.002 > pf2.7z &&',
			`echo "${PF2.sha256}  pf2.7z" | sha256sum -c &&`,
			// One thread: with more it needs more memory than the plan has.
			'7z/usr/bin/7zz x -y -bd -mmt=1 pf2.7z && touch ".pf2-$V"; R=$?; rm -rf pf2.7z 7z 7z.deb; return $R; }',
			'[ -e ".pf2-$V" ] || install || exit 1',
			// The mod loads the engine under its client names and brings no server_srv.so.
			// biome-ignore lint/suspicious/noTemplateCurlyInString: shell syntax, on purpose
			'for f in bin/*_srv.so; do ln -sf "${f##*/}" "${f%_srv.so}.so"; done; ln -sf server.so pf2/bin/server_srv.so; rm -f bin/libstdc++.so.6',
			...SETTINGS,
			'exec ./srcds_run -game pf2 -console -norestart -strictportbind -port 27015 +ip 0.0.0.0 "$@"',
		]),
		configFiles: [
			{ label: "server.cfg", path: "pf2/cfg/server.cfg" },
			{ label: "Map cycle", path: "pf2/cfg/mapcycle.txt" },
			{ label: "MOTD", path: "pf2/cfg/motd.txt" },
		],
		consoleInput: true,
		description:
			"Team Fortress 2 as its early trailers showed it: grenades, armour and the older maps.",
		docsUrl: "https://prefortress.com/download/",
		env: {},
		family: "generic",
		firstBootMinutes: 15,
		id: "pf2",
		installSizeGb: 8,
		joinHint:
			"Players need Pre-Fortress 2 0.7.6 from prefortress.com and Source SDK Base 2013 Multiplayer.",
		minMemoryMb: 1536,
		name: "Pre-Fortress 2",
		ports: PORTS,
		query: "a2s",
		quickCommands: SOURCE_QUICK_COMMANDS,
		recommendedPlan: "spark",
		shortName: "PF2",
		startedPattern:
			"VAC secure mode is activated|Connection to Steam servers successful",
		steamAppId: 243_750,
		stopCommand: "quit",
		tier: "community",
		variables: variables("Alchemy PF2", "ctf_2fort"),
		// The wake answer holds a 16 bit Steam id; these are longer.
		wakeOnConnect: false,
	},
	tf2c: {
		...IMAGE,
		command: scriptOnTerminal([
			STEAM_GET,
			'cd "$STEAMAPPDIR"; get . 3557020; get tf2 232250',
			...SETTINGS,
			'[ -z "$SRCDS_TOKEN" ] || set -- "$@" +sv_setsteamaccount "$SRCDS_TOKEN"',
			// It aborts after the game has closed: no core file in the server's folder.
			"ulimit -c 0",
			'exec ./srcds.sh -game tf2classified -tf_path "$STEAMAPPDIR/tf2" -console -strictportbind -port 27015 +ip 0.0.0.0 "$@"',
		]),
		configFiles: [
			{ label: "server.cfg", path: "tf2classified/cfg/server.cfg" },
			{ label: "Map cycle", path: "tf2classified/cfg/mapcycle.txt" },
			{ label: "MOTD", path: "tf2classified/cfg/motd.txt" },
		],
		consoleInput: true,
		description:
			"Team Fortress 2 Classic, now on Steam as Classified: the older game with four teams, VIP and Domination.",
		docsUrl: "https://wiki.tf2classified.com/wiki/Dedicated_Linux_server",
		env: {},
		family: "generic",
		firstBootMinutes: 25,
		id: "tf2c",
		installSizeGb: 23,
		joinHint:
			"In the game, open the server browser and search for the server name, or add this address as a favourite.",
		minMemoryMb: 2048,
		name: "Team Fortress 2 Classified",
		ports: PORTS,
		query: "a2s",
		quickCommands: TF2_QUICK_COMMANDS,
		recommendedPlan: "ember",
		shortName: "TF2C",
		startedPattern:
			"VAC secure mode is activated|Connection to Steam servers successful",
		steamAppId: 3_545_060,
		stopCommand: "quit",
		tier: "community",
		variables: [
			...variables("Alchemy TF2C", "ctf_2fort"),
			{
				default: "",
				description:
					"Game Server Login Token from steamcommunity.com/dev/managegameservers (app 3545060). Optional.",
				forceEmpty: true,
				key: "SRCDS_TOKEN",
				label: "Steam GSLT",
				requiresRestart: true,
				role: "gslt",
				type: "secret",
				userEditable: true,
			},
		],
		// The wake answer holds a 16 bit Steam id; these are longer.
		wakeOnConnect: false,
	},
};
