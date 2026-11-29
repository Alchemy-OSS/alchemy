import { choiceField, numberField, textField, toggleField } from "./fields";
import type { ConfigFormSchema } from "./types";

/**
 * Counter-Strike 2 `server.cfg` (and `gamemode_*_server.cfg`).
 *
 * Cvars, defaults and meanings:
 * https://developer.valvesoftware.com/wiki/List_of_Counter-Strike_2_console_commands_and_variables
 * (read 2026-11-28). That list has no minimum or maximum columns, so number
 * fields carry no range unless the description lists the allowed values
 * (those are choices). It shows "0" as the default of some text cvars
 * (sv_password, rcon_password, sv_tags, mp_teamname_1, mp_teamname_2); the
 * form uses an empty default for them, as their descriptions say an empty
 * value means "not set".
 *
 * A cfg file is read when a map loads, so changes need a restart (or a map
 * change). Hostname and the passwords are also passed at launch by the
 * joedwards32/cs2 image (https://github.com/joedwards32/CS2, steamrt4/etc/entry.sh).
 */

const ON_OFF_DEFAULT = { off: "0", on: "1" };

export const CS2_SERVER_CFG: ConfigFormSchema = {
	dialect: "source-cfg",
	fields: [
		// Players
		textField(
			{
				default: "",
				group: "Players",
				help: "Name shown in the server browser.",
				key: "hostname",
				label: "Server name",
			},
			{ managedBy: { kind: "startup-also", variable: "CS2_SERVERNAME" } }
		),
		textField(
			{
				default: "",
				group: "Players",
				help: "Players need this password to join. Empty means anyone can join.",
				key: "sv_password",
				label: "Join password",
			},
			{
				managedBy: { kind: "startup-also", variable: "CS2_PW" },
				secret: true,
			}
		),
		numberField({
			default: "-1",
			group: "Players",
			help: "Player limit shown in the server browser. -1 shows the real limit.",
			key: "sv_visiblemaxplayers",
			label: "Shown player limit",
		}),
		numberField({
			default: "2",
			group: "Players",
			help: "How many spectators may watch a match.",
			key: "mp_spectators_max",
			label: "Maximum spectators",
		}),
		toggleField({
			default: "true",
			group: "Players",
			help: "Kicks players who are idle or hurt their own team.",
			key: "mp_autokick",
			label: "Kick idle and team-killing players",
		}),
		toggleField({
			default: "true",
			group: "Players",
			help: "Moves players so the teams stay even.",
			key: "mp_autoteambalance",
			label: "Balance teams",
		}),
		numberField({
			default: "2",
			group: "Players",
			help: "How many more players one team may have than the other. 0 turns the check off.",
			key: "mp_limitteams",
			label: "Team size difference",
		}),
		choiceField(
			{
				default: "1",
				group: "Players",
				help: "Which players with a matchmaking cooldown are kicked.",
				key: "sv_kick_players_with_cooldown",
				label: "Kick players with a cooldown",
			},
			[
				{ label: "Don't kick (insecure servers only)", value: "0" },
				{ label: "Untrusted or convicted players", value: "1" },
				{ label: "Anyone with a cooldown", value: "2" },
			]
		),
		textField({
			default: "",
			group: "Players",
			help: "Overrides the first team's name.",
			key: "mp_teamname_1",
			label: "Team 1 name",
		}),
		textField({
			default: "",
			group: "Players",
			help: "Overrides the second team's name.",
			key: "mp_teamname_2",
			label: "Team 2 name",
		}),
		numberField({
			default: "1",
			group: "Players",
			help: "Total number of bots in the game.",
			key: "bot_quota",
			label: "Number of bots",
		}),
		choiceField(
			{
				default: "competitive",
				group: "Players",
				help: "How the bot count is used. Fill keeps that many players in total; match keeps one bot per that many people.",
				key: "bot_quota_mode",
				label: "Bot count mode",
			},
			[
				{ label: "Normal", value: "normal" },
				{ label: "Fill", value: "fill" },
				{ label: "Match", value: "match" },
				{ label: "Competitive", value: "competitive" },
			]
		),
		choiceField(
			{
				default: "2",
				group: "Players",
				help: "How good bots are.",
				key: "bot_difficulty",
				label: "Bot skill",
			},
			[
				{ label: "Easy", value: "0" },
				{ label: "Normal", value: "1" },
				{ label: "Hard", value: "2" },
				{ label: "Expert", value: "3" },
			]
		),
		toggleField({
			default: "true",
			group: "Players",
			help: "Bots wait until a person joins.",
			key: "bot_join_after_player",
			label: "Bots wait for a player",
		}),
		choiceField(
			{
				default: "normal",
				group: "Players",
				help: "How much bots talk.",
				key: "bot_chatter",
				label: "Bot chatter",
			},
			[
				{ label: "Off", value: "off" },
				{ label: "Radio only", value: "radio" },
				{ label: "Minimal", value: "minimal" },
				{ label: "Normal", value: "normal" },
			]
		),
		toggleField({
			default: "false",
			group: "Players",
			help: "When the server is empty, only members of the Steam group can join.",
			key: "sv_steamgroup_exclusive",
			label: "Steam group members first",
		}),
		textField({
			default: "0",
			group: "Players",
			help: "ID of the Steam group this server belongs to.",
			key: "sv_steamgroup",
			label: "Steam group ID",
		}),

		// World
		numberField(
			{
				default: "800",
				group: "World",
				help: "Strength of gravity.",
				key: "sv_gravity",
				label: "Gravity",
			},
			{ integer: false }
		),
		toggleField({
			default: "true",
			group: "World",
			help: "Weapons placed in the map stay when a match starts.",
			key: "mp_weapons_allow_map_placed",
			label: "Keep weapons placed in the map",
		}),

		// Rules
		toggleField({
			default: "false",
			group: "Rules",
			help: "Allows cheat commands on the server.",
			key: "sv_cheats",
			label: "Allow cheats",
		}),
		toggleField({
			default: "true",
			group: "Rules",
			help: "Players can hurt their own teammates.",
			key: "mp_friendlyfire",
			label: "Friendly fire",
		}),
		numberField(
			{
				default: "0",
				group: "Rules",
				help: "Minutes of play on each map. 0 means no limit.",
				key: "mp_timelimit",
				label: "Time per map (minutes)",
			},
			{ integer: false }
		),
		numberField({
			default: "15",
			group: "Rules",
			help: "Rounds played before the map changes.",
			key: "mp_maxrounds",
			label: "Rounds per match",
		}),
		numberField(
			{
				default: "3",
				group: "Rules",
				help: "Minutes each round lasts.",
				key: "mp_roundtime",
				label: "Round length (minutes)",
			},
			{ integer: false }
		),
		numberField(
			{
				default: "2.25",
				group: "Rules",
				help: "Minutes each bomb round lasts. 0 uses the normal round length.",
				key: "mp_roundtime_defuse",
				label: "Bomb round length (minutes)",
			},
			{ integer: false }
		),
		numberField(
			{
				default: "2",
				group: "Rules",
				help: "Minutes each hostage round lasts. 0 uses the normal round length.",
				key: "mp_roundtime_hostage",
				label: "Hostage round length (minutes)",
			},
			{ integer: false }
		),
		numberField(
			{
				default: "5",
				group: "Rules",
				help: "Seconds players stay frozen when a round starts.",
				key: "mp_freezetime",
				label: "Freeze time (seconds)",
			},
			{ integer: false }
		),
		numberField(
			{
				default: "45",
				group: "Rules",
				help: "Seconds after the round starts that players can still buy.",
				key: "mp_buytime",
				label: "Buy time (seconds)",
			},
			{ integer: false }
		),
		choiceField(
			{
				default: "0",
				group: "Rules",
				help: "Who can buy outside the buy zones.",
				key: "mp_buy_anywhere",
				label: "Buy anywhere",
			},
			[
				{ label: "Nobody", value: "0" },
				{ label: "Both teams", value: "1" },
				{ label: "Terrorists", value: "2" },
				{ label: "Counter-Terrorists", value: "3" },
			]
		),
		numberField({
			default: "1000",
			group: "Rules",
			help: "Money each player starts with.",
			key: "mp_startmoney",
			label: "Starting money",
		}),
		numberField({
			default: "10000",
			group: "Rules",
			help: "Most money a player can hold.",
			key: "mp_maxmoney",
			label: "Money limit",
		}),
		toggleField({
			default: "true",
			group: "Rules",
			help: "Players earn money for things they do in the game.",
			key: "mp_playercashawards",
			label: "Player money rewards",
		}),
		toggleField({
			default: "true",
			group: "Rules",
			help: "Teams earn money for things they do in the game.",
			key: "mp_teamcashawards",
			label: "Team money rewards",
		}),
		numberField(
			{
				default: "90",
				group: "Rules",
				help: "Seconds of warmup before the match.",
				key: "mp_warmuptime",
				label: "Warmup (seconds)",
			},
			{ integer: false }
		),
		toggleField({
			default: "false",
			group: "Rules",
			help: "Teams switch sides at half time.",
			key: "mp_halftime",
			label: "Switch sides at half time",
		}),
		toggleField({
			default: "true",
			group: "Rules",
			help: "A team that can no longer be caught wins straight away.",
			key: "mp_match_can_clinch",
			label: "End the match early when it's decided",
		}),
		toggleField({
			default: "false",
			group: "Rules",
			help: "A tied match goes to extra rounds.",
			key: "mp_overtime_enable",
			label: "Overtime",
		}),
		numberField({
			default: "6",
			group: "Rules",
			help: "Extra rounds played in overtime.",
			key: "mp_overtime_maxrounds",
			label: "Overtime rounds",
		}),
		numberField(
			{
				default: "40",
				group: "Rules",
				help: "Seconds from planting the bomb until it explodes.",
				key: "mp_c4timer",
				label: "Bomb timer (seconds)",
			},
			{ integer: false }
		),
		toggleField({
			default: "true",
			group: "Rules",
			help: "One player gets the bomb on maps that have one.",
			key: "mp_give_player_c4",
			label: "Give a player the bomb",
		}),
		numberField(
			{
				default: "15",
				group: "Rules",
				help: "Seconds after the round starts that players can still join.",
				key: "mp_join_grace_time",
				label: "Late join time (seconds)",
			},
			{ integer: false }
		),
		numberField(
			{
				default: "10",
				group: "Rules",
				help: "Seconds between a win and the next round.",
				key: "mp_round_restart_delay",
				label: "Pause between rounds (seconds)",
			},
			{ integer: false }
		),
		numberField(
			{
				default: "3",
				group: "Rules",
				help: "Seconds the win screen shows between matches and halves.",
				key: "mp_win_panel_display_time",
				label: "Win screen time (seconds)",
			},
			{ integer: false }
		),
		toggleField({
			default: "false",
			group: "Rules",
			help: "Counter-Terrorists come back after dying.",
			key: "mp_respawn_on_death_ct",
			label: "Respawn Counter-Terrorists",
		}),
		toggleField({
			default: "false",
			group: "Rules",
			help: "Terrorists come back after dying.",
			key: "mp_respawn_on_death_t",
			label: "Respawn Terrorists",
		}),
		choiceField(
			{
				default: "0",
				group: "Rules",
				help: "Who spawns at random places.",
				key: "mp_randomspawn",
				label: "Random spawns",
			},
			[
				{ label: "Nobody", value: "0" },
				{ label: "Both teams", value: "1" },
				{ label: "Terrorists", value: "2" },
				{ label: "Counter-Terrorists", value: "3" },
			]
		),
		choiceField(
			{
				default: "2",
				group: "Rules",
				help: "Whether teammates block each other.",
				key: "mp_solid_teammates",
				label: "Solid teammates",
			},
			[
				{ label: "Walk through each other", value: "0" },
				{ label: "Solid", value: "1" },
				{ label: "Solid, can stand on heads", value: "2" },
			]
		),
		choiceField(
			{
				default: "2",
				group: "Rules",
				help: "Armor players get for free.",
				key: "mp_free_armor",
				label: "Free armor",
			},
			[
				{ label: "None", value: "0" },
				{ label: "Kevlar", value: "1" },
				{ label: "Kevlar and helmet", value: "2" },
			]
		),
		choiceField(
			{
				default: "1",
				group: "Rules",
				help: "Gun a player drops when they die.",
				key: "mp_death_drop_gun",
				label: "Drop gun on death",
			},
			[
				{ label: "None", value: "0" },
				{ label: "Best gun", value: "1" },
				{ label: "Current or best gun", value: "2" },
			]
		),
		numberField({
			default: "0",
			group: "Rules",
			help: "Limits what dead players can watch.",
			key: "mp_forcecamera",
			label: "Spectator camera limits",
		}),
		toggleField({
			default: "false",
			group: "Rules",
			help: "Everyone can hurt everyone, including teammates.",
			key: "mp_teammates_are_enemies",
			label: "Everyone for themselves",
		}),
		toggleField({
			default: "false",
			group: "Rules",
			help: "Only shots to the head do damage.",
			key: "mp_damage_headshot_only",
			label: "Headshots only",
		}),
		toggleField({
			default: "false",
			group: "Rules",
			help: "Rounds don't end when a team wins. Good for practice.",
			key: "mp_ignore_round_win_conditions",
			label: "Rounds never end",
		}),
		toggleField({
			default: "false",
			group: "Rules",
			help: "Players can run faster than the normal top speed.",
			key: "sv_enablebunnyhopping",
			label: "Allow bunny hopping",
		}),
		toggleField({
			default: "false",
			group: "Rules",
			help: "Players jump again by holding the jump key.",
			key: "sv_autobunnyhopping",
			label: "Automatic bunny hopping",
		}),
		toggleField({
			default: "false",
			group: "Rules",
			help: "Everyone hears everyone's voice, not only their team.",
			key: "sv_alltalk",
			label: "All players hear each other",
		}),
		toggleField({
			default: "true",
			group: "Rules",
			help: "Dead players can talk to living players.",
			key: "sv_deadtalk",
			label: "Dead players can talk",
		}),
		toggleField({
			default: "false",
			group: "Rules",
			help: "Anyone, spectators too, can talk to anyone.",
			key: "sv_full_alltalk",
			label: "Everyone can talk to everyone",
		}),
		toggleField({
			default: "false",
			group: "Rules",
			help: "Dead players hear dead enemies.",
			key: "sv_talk_enemy_dead",
			label: "Hear dead enemies",
		}),
		toggleField({
			default: "false",
			group: "Rules",
			help: "Living players hear living enemies.",
			key: "sv_talk_enemy_living",
			label: "Hear living enemies",
		}),
		toggleField({
			default: "true",
			group: "Rules",
			help: "Players can start votes.",
			key: "sv_allow_votes",
			label: "Allow votes",
		}),
		toggleField({
			default: "false",
			group: "Rules",
			help: "Spectators can start votes.",
			key: "sv_vote_allow_spectators",
			label: "Spectators can vote",
		}),
		toggleField({
			default: "false",
			group: "Rules",
			help: "Players vote for the next map when the match ends.",
			key: "mp_endmatch_votenextmap",
			label: "Vote for the next map",
		}),
		toggleField({
			default: "false",
			group: "Rules",
			help: "Restart the match at the end instead of loading a new map.",
			key: "mp_match_end_restart",
			label: "Restart instead of changing map",
		}),

		// Network
		toggleField({
			default: "false",
			group: "Network",
			help: "Only players on the same local network can join. Leave off for an internet server.",
			key: "sv_lan",
			label: "Local network only",
		}),
		numberField({
			default: "-1",
			group: "Network",
			help: "Part of the world the server is listed in.",
			key: "sv_region",
			label: "Server browser region",
		}),
		textField({
			default: "",
			group: "Network",
			help: "Words that help players find the server, separated by commas.",
			key: "sv_tags",
			label: "Server tags",
		}),
		numberField({
			default: "0",
			group: "Network",
			help: "Most bandwidth per player. 0 means no limit.",
			key: "sv_maxrate",
			label: "Maximum bandwidth",
		}),
		numberField({
			default: "98304",
			group: "Network",
			help: "Least bandwidth per player. 0 means no limit.",
			key: "sv_minrate",
			label: "Minimum bandwidth",
		}),
		toggleField({
			default: "true",
			group: "Network",
			help: "The server uses almost no CPU while nobody is connected.",
			key: "sv_hibernate_when_empty",
			label: "Idle when empty",
		}),
		numberField(
			{
				default: "5",
				group: "Network",
				help: "Seconds after the last player leaves before the server idles.",
				key: "sv_hibernate_postgame_delay",
				label: "Idle after (seconds)",
			},
			{ integer: false }
		),
		toggleField({
			default: "false",
			group: "Network",
			help: "Turns on SourceTV so people can watch matches.",
			key: "tv_enable",
			label: "SourceTV",
		}),
		numberField(
			{
				default: "105",
				group: "Network",
				help: "Seconds the SourceTV broadcast runs behind the game.",
				key: "tv_delay",
				label: "SourceTV delay (seconds)",
			},
			{ integer: false }
		),
		toggleField({
			default: "false",
			group: "Network",
			help: "Records every match as a SourceTV demo.",
			key: "tv_autorecord",
			label: "Record every match",
		}),

		// Advanced
		textField(
			{
				default: "",
				group: "Advanced",
				help: "Password for the remote console.",
				key: "rcon_password",
				label: "Remote console password",
			},
			{
				managedBy: { kind: "startup-also", variable: "CS2_RCONPW" },
				secret: true,
			}
		),
		toggleField({
			default: "false",
			group: "Advanced",
			help: "Allows cheat-only infinite ammo.",
			key: "sv_infinite_ammo",
			label: "Infinite ammo",
		}),
		toggleField({
			default: "false",
			group: "Advanced",
			help: "Writes server information to a log file.",
			key: "sv_logfile",
			label: "Write a log file",
		}),
		toggleField({
			default: "true",
			group: "Advanced",
			help: "Shows log lines in the console.",
			key: "sv_logecho",
			label: "Show log in the console",
		}),
		toggleField({
			default: "false",
			group: "Advanced",
			help: "Writes bans to the server log.",
			key: "sv_logbans",
			label: "Log bans",
		}),
		choiceField(
			{
				default: "0",
				group: "Advanced",
				help: "Which attacks are written to the log.",
				key: "mp_logdetail",
				label: "Log attacks",
			},
			[
				{ label: "Off", value: "0" },
				{ label: "Enemy attacks", value: "1" },
				{ label: "Teammate attacks", value: "2" },
				{ label: "Both", value: "3" },
			]
		),
	],
	id: "cs2-server-cfg",
	sources: [
		"https://developer.valvesoftware.com/wiki/List_of_Counter-Strike_2_console_commands_and_variables",
		"https://github.com/joedwards32/CS2",
	],
	title: "Counter-Strike 2 server settings",
	toggleWords: ON_OFF_DEFAULT,
};
