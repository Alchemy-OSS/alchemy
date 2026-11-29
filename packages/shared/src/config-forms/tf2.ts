import { choiceField, numberField, textField, toggleField } from "./fields";
import type { ConfigFormSchema } from "./types";

/**
 * Team Fortress 2 `tf/cfg/server.cfg`.
 *
 * Cvars, defaults, minimums, maximums and meanings:
 * https://developer.valvesoftware.com/wiki/List_of_Team_Fortress_2_console_commands_and_variables
 * (read 2026-11-28). Ranges are set only where that list gives them.
 *
 * A cfg file is read when a map loads, so changes need a restart (or a map
 * change). The cm2network/tf2 image also passes hostname (through the file
 * on first start), rcon_password, sv_password and sv_region at launch
 * (https://github.com/CM2Walki/TF2, etc/entry.sh).
 */

export const TF2_SERVER_CFG: ConfigFormSchema = {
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
			{ managedBy: { kind: "startup-also", variable: "SRCDS_HOSTNAME" } }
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
				managedBy: { kind: "startup-also", variable: "SRCDS_PW" },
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
		choiceField(
			{
				default: "1",
				group: "Players",
				help: "How teams are kept even.",
				key: "mp_autoteambalance",
				label: "Balance teams",
			},
			[
				{ label: "Off", value: "0" },
				{ label: "Move players", value: "1" },
				{ label: "Ask for volunteers", value: "2" },
			]
		),
		numberField(
			{
				default: "1",
				group: "Players",
				help: "How many more players one team may have than the other. 0 turns the check off.",
				key: "mp_teams_unbalance_limit",
				label: "Team size difference",
			},
			{ max: 30, min: 0 }
		),
		choiceField(
			{
				default: "1",
				group: "Players",
				help: "What happens to players who stay idle too long.",
				key: "mp_idledealmethod",
				label: "Idle players",
			},
			[
				{ label: "Move to spectators, then kick", value: "1" },
				{ label: "Kick", value: "2" },
			]
		),
		numberField({
			default: "3",
			group: "Players",
			help: "Minutes a player may be idle.",
			key: "mp_idlemaxtime",
			label: "Idle time limit (minutes)",
		}),
		toggleField({
			default: "1.0",
			group: "Players",
			help: "Players can join as spectators.",
			key: "mp_allowspectators",
			label: "Allow spectators",
		}),
		toggleField({
			default: "0",
			group: "Players",
			help: "Only one player of each class per team.",
			key: "mp_highlander",
			label: "Highlander mode",
		}),
		numberField(
			{
				default: "0",
				group: "Players",
				help: "Most players per class. 0 means no limit.",
				key: "tf_classlimit",
				label: "Players per class",
			},
			{ min: 0 }
		),
		numberField({
			default: "0",
			group: "Players",
			help: "Total number of bots in the game.",
			key: "tf_bot_quota",
			label: "Number of bots",
		}),
		choiceField(
			{
				default: "normal",
				group: "Players",
				help: "How the bot count is used. Fill keeps that many players in total; match keeps one bot per that many people.",
				key: "tf_bot_quota_mode",
				label: "Bot count mode",
			},
			[
				{ label: "Normal", value: "normal" },
				{ label: "Fill", value: "fill" },
				{ label: "Match", value: "match" },
			]
		),
		choiceField(
			{
				default: "1",
				group: "Players",
				help: "How good bots are.",
				key: "tf_bot_difficulty",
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
			default: "1",
			group: "Players",
			help: "Bots wait until a person joins.",
			key: "tf_bot_join_after_player",
			label: "Bots wait for a player",
		}),
		toggleField({
			default: "1",
			group: "Players",
			help: "Bots leave to make room for people.",
			key: "tf_bot_auto_vacate",
			label: "Bots make room for players",
		}),
		toggleField({
			default: "1",
			group: "Players",
			help: "Players can start votes.",
			key: "sv_allow_votes",
			label: "Allow votes",
		}),
		toggleField({
			default: "0",
			group: "Players",
			help: "Players can vote to kick someone.",
			key: "sv_vote_issue_kick_allowed",
			label: "Vote to kick",
		}),
		numberField({
			default: "20",
			group: "Players",
			help: "Minutes a player kicked by vote stays banned. 0 turns this off.",
			key: "sv_vote_kick_ban_duration",
			label: "Vote kick ban (minutes)",
		}),
		toggleField({
			default: "0",
			group: "Players",
			help: "Players can vote to change the map.",
			key: "sv_vote_issue_changelevel_allowed",
			label: "Vote to change map",
		}),
		toggleField({
			default: "1",
			group: "Players",
			help: "Players can vote for the next map.",
			key: "sv_vote_issue_nextlevel_allowed",
			label: "Vote for the next map",
		}),
		toggleField({
			default: "1",
			group: "Players",
			help: "Players can vote to mix up the teams.",
			key: "sv_vote_issue_scramble_teams_allowed",
			label: "Vote to scramble teams",
		}),
		toggleField({
			default: "0",
			group: "Players",
			help: "Players can vote to restart the game.",
			key: "sv_vote_issue_restart_game_allowed",
			label: "Vote to restart",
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

		// Rules
		toggleField({
			default: "0",
			group: "Rules",
			help: "Allows cheat commands on the server.",
			key: "sv_cheats",
			label: "Allow cheats",
		}),
		toggleField({
			default: "0",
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
		toggleField({
			default: "0",
			group: "Rules",
			help: "End the match right when time runs out instead of after the round.",
			key: "mp_match_end_at_timelimit",
			label: "End exactly at the time limit",
		}),
		numberField(
			{
				default: "0",
				group: "Rules",
				help: "Rounds played before the map changes. 0 means no limit.",
				key: "mp_maxrounds",
				label: "Rounds per map",
			},
			{ min: 0 }
		),
		numberField(
			{
				default: "0",
				group: "Rules",
				help: "Score a team needs before the map changes. 0 means no limit.",
				key: "mp_winlimit",
				label: "Win limit",
			},
			{ min: 0 }
		),
		numberField(
			{
				default: "0",
				group: "Rules",
				help: "Score lead a team needs before the map changes. 0 means no limit.",
				key: "mp_windifference",
				label: "Winning lead",
			},
			{ min: 0 }
		),
		numberField(
			{
				default: "3",
				group: "Rules",
				help: "Captures that win a round on capture the flag and PASS Time maps. 0 turns this off.",
				key: "tf_flag_caps_per_round",
				label: "Flag captures per round",
			},
			{ min: 0 }
		),
		toggleField({
			default: "1",
			group: "Rules",
			help: "Random critical hits happen.",
			key: "tf_weapon_criticals",
			label: "Random critical hits",
		}),
		toggleField({
			default: "1",
			group: "Rules",
			help: "Turns off the random spread of damage.",
			key: "tf_damage_disablespread",
			label: "No random damage spread",
		}),
		toggleField({
			default: "0",
			group: "Rules",
			help: "Weapons that fire many pellets use a fixed pattern.",
			key: "tf_use_fixed_weaponspreads",
			label: "Fixed shotgun spread",
		}),
		toggleField({
			default: "0",
			group: "Rules",
			help: "Turns off waiting times before players come back.",
			key: "mp_disable_respawn_times",
			label: "Instant respawn",
		}),
		numberField(
			{
				default: "10.0",
				group: "Rules",
				help: "Seconds between waves of players coming back.",
				key: "mp_respawnwavetime",
				label: "Respawn wave time (seconds)",
			},
			{ integer: false }
		),
		toggleField({
			default: "0",
			group: "Rules",
			help: "A round with no winner goes to sudden death.",
			key: "mp_stalemate_enable",
			label: "Sudden death",
		}),
		numberField({
			default: "240",
			group: "Rules",
			help: "Seconds a sudden death round lasts.",
			key: "mp_stalemate_timelimit",
			label: "Sudden death length (seconds)",
		}),
		toggleField({
			default: "0",
			group: "Rules",
			help: "Only melee weapons during sudden death.",
			key: "mp_stalemate_meleeonly",
			label: "Melee only in sudden death",
		}),
		toggleField({
			default: "1",
			group: "Rules",
			help: "The server mixes up teams when they are uneven.",
			key: "mp_scrambleteams_auto",
			label: "Scramble teams automatically",
		}),
		numberField(
			{
				default: "15",
				group: "Rules",
				help: "Seconds after a round win before the next round.",
				key: "mp_bonusroundtime",
				label: "Time after a win (seconds)",
			},
			{ max: 15, min: 5 }
		),
		numberField(
			{
				default: "10",
				group: "Rules",
				help: "Seconds players can chat after the game ends.",
				key: "mp_chattime",
				label: "Chat time at the end (seconds)",
			},
			{ max: 120, min: 1 }
		),
		toggleField({
			default: "1",
			group: "Rules",
			help: "Wait times between rounds are used.",
			key: "mp_enableroundwaittime",
			label: "Wait between rounds",
		}),
		toggleField({
			default: "0",
			group: "Rules",
			help: "Turns on tournament mode.",
			key: "mp_tournament",
			label: "Tournament mode",
		}),
		toggleField({
			default: "0",
			group: "Rules",
			help: "Players can use the use key while playing.",
			key: "tf_allow_player_use",
			label: "Allow the use key",
		}),
		choiceField(
			{
				default: "0",
				group: "Rules",
				help: "When players can switch weapons while taunting.",
				key: "tf_allow_taunt_switch",
				label: "Switch weapons while taunting",
			},
			[
				{ label: "Never", value: "0" },
				{ label: "At the start of a taunt", value: "1" },
				{ label: "Any time", value: "2" },
			]
		),
		choiceField(
			{
				default: "1",
				group: "Rules",
				help: "When players break apart on death.",
				key: "tf_playergib",
				label: "Gibs",
			},
			[
				{ label: "Never", value: "0" },
				{ label: "Normal", value: "1" },
				{ label: "Always", value: "2" },
			]
		),
		numberField({
			default: "10",
			group: "Rules",
			help: "Seconds teammates glow after they come back.",
			key: "tf_spawn_glows_duration",
			label: "Respawn glow (seconds)",
		}),
		toggleField({
			default: "0",
			group: "Rules",
			help: "Players' screens go black when they die.",
			key: "mp_fadetoblack",
			label: "Black screen on death",
		}),
		toggleField({
			default: "1",
			group: "Rules",
			help: "An icon shows over players who are talking.",
			key: "mp_show_voice_icons",
			label: "Voice icons",
		}),
		toggleField({
			default: "0",
			group: "Rules",
			help: "Everyone hears everyone, not only their team.",
			key: "sv_alltalk",
			label: "All players hear each other",
		}),
		toggleField({
			default: "0",
			group: "Rules",
			help: "Turns on the birthday event.",
			key: "tf_birthday",
			label: "Birthday mode",
		}),
		toggleField({
			default: "0",
			group: "Rules",
			help: "The announcer nags during overtime.",
			key: "tf_overtime_nag",
			label: "Overtime announcer",
		}),

		// Network
		toggleField({
			default: "0",
			group: "Network",
			help: "Only players on the same local network can join. Leave off for an internet server.",
			key: "sv_lan",
			label: "Local network only",
		}),
		numberField(
			{
				default: "-1",
				group: "Network",
				help: "Part of the world the server is listed in.",
				key: "sv_region",
				label: "Server browser region",
			},
			{},
			{ managedBy: { kind: "startup-also", variable: "SRCDS_REGION" } }
		),
		textField({
			default: "",
			group: "Network",
			help: "Words that help players find the server, separated by commas.",
			key: "sv_tags",
			label: "Server tags",
		}),
		toggleField({
			default: "1",
			group: "Network",
			help: "Players can download missing files such as maps.",
			key: "sv_allowdownload",
			label: "Allow downloads",
		}),
		toggleField({
			default: "1",
			group: "Network",
			help: "Players can upload their own sprays and other custom files.",
			key: "sv_allowupload",
			label: "Allow uploads",
		}),
		textField({
			default: "",
			group: "Network",
			help: "Web address players download missing files from.",
			key: "sv_downloadurl",
			label: "Download address",
		}),
		numberField({
			default: "0",
			group: "Network",
			help: "Most bandwidth per player. 0 means no limit.",
			key: "sv_maxrate",
			label: "Maximum bandwidth",
		}),
		numberField({
			default: "3500",
			group: "Network",
			help: "Least bandwidth per player. 0 means no limit.",
			key: "sv_minrate",
			label: "Minimum bandwidth",
		}),
		numberField({
			default: "10",
			group: "Network",
			help: "Fewest updates per second the server sends.",
			key: "sv_minupdaterate",
			label: "Minimum update rate",
		}),
		numberField({
			default: "66",
			group: "Network",
			help: "Most updates per second the server sends.",
			key: "sv_maxupdaterate",
			label: "Maximum update rate",
		}),
		numberField({
			default: "10",
			group: "Network",
			help: "Fewest commands per second players send. 0 means no limit.",
			key: "sv_mincmdrate",
			label: "Minimum command rate",
		}),
		numberField({
			default: "66",
			group: "Network",
			help: "Most commands per second players send.",
			key: "sv_maxcmdrate",
			label: "Maximum command rate",
		}),
		numberField({
			default: "65",
			group: "Network",
			help: "Seconds without hearing from a player before they are dropped.",
			key: "sv_timeout",
			label: "Connection timeout (seconds)",
		}),
		toggleField({
			default: "0",
			group: "Network",
			help: "Turns on SourceTV so people can watch matches.",
			key: "tv_enable",
			label: "SourceTV",
		}),
		numberField(
			{
				default: "30",
				group: "Network",
				help: "Seconds the SourceTV broadcast runs behind the game.",
				key: "tv_delay",
				label: "SourceTV delay (seconds)",
			},
			{ integer: false, max: 120, min: 0 }
		),
		toggleField({
			default: "0",
			group: "Network",
			help: "Records every game as a SourceTV demo.",
			key: "tv_autorecord",
			label: "Record every game",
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
				managedBy: { kind: "startup-also", variable: "SRCDS_RCONPW" },
				secret: true,
			}
		),
		numberField(
			{
				default: "0",
				group: "Advanced",
				help: "Minutes to ban someone who gets the remote console password wrong too often.",
				key: "sv_rcon_banpenalty",
				label: "Wrong password ban (minutes)",
			},
			{ min: 0 }
		),
		numberField(
			{
				default: "10",
				group: "Advanced",
				help: "Wrong remote console passwords before a ban.",
				key: "sv_rcon_maxfailures",
				label: "Wrong passwords before a ban",
			},
			{ max: 20, min: 1 }
		),
		numberField(
			{
				default: "5",
				group: "Advanced",
				help: "Wrong passwords within the time window below that lead to a ban.",
				key: "sv_rcon_minfailures",
				label: "Quick wrong passwords before a ban",
			},
			{ max: 20, min: 1 }
		),
		numberField(
			{
				default: "30",
				group: "Advanced",
				help: "Seconds that wrong remote console passwords are counted for.",
				key: "sv_rcon_minfailuretime",
				label: "Wrong password window (seconds)",
			},
			{ min: 1 }
		),
		toggleField({
			default: "1",
			group: "Advanced",
			help: "Writes server information to a log file.",
			key: "sv_logfile",
			label: "Write a log file",
		}),
		toggleField({
			default: "1",
			group: "Advanced",
			help: "Shows log lines in the console.",
			key: "sv_logecho",
			label: "Show log in the console",
		}),
		toggleField({
			default: "0",
			group: "Advanced",
			help: "Writes bans to the server log.",
			key: "sv_logbans",
			label: "Log bans",
		}),
		toggleField({
			default: "0",
			group: "Advanced",
			help: "Keeps the whole log in one file.",
			key: "sv_log_onefile",
			label: "One log file",
		}),
		toggleField({
			default: "1",
			group: "Advanced",
			help: "Players' scripts may use the wait command.",
			key: "sv_allow_wait_command",
			label: "Allow the wait command",
		}),
	],
	id: "tf2-server-cfg",
	sources: [
		"https://developer.valvesoftware.com/wiki/List_of_Team_Fortress_2_console_commands_and_variables",
		"https://github.com/CM2Walki/TF2",
	],
	title: "Team Fortress 2 server settings",
	toggleWords: { off: "0", on: "1" },
};
