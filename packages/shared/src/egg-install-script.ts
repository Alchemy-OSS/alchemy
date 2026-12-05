/**
 * The standard SteamCMD install script of a Pterodactyl egg, as a fixed
 * list of known lines. The egg importer (`./egg-import`) reads an egg's
 * install script only to find the Steam app id and to check that it is
 * this script. The script is never stored and never run: an egg with any
 * other line is refused and needs a person.
 */

const WINDOWS_SWITCH = String.raw`\$\( \[\[ "\$\{WINDOWS_INSTALL\}" == "1" \]\] && printf %s '\+@sSteamCmdForcePlatformType windows' \)`;
const BETA_SWITCH = String.raw`\$\( \[\[ -z \$\{SRCDS_BETAID\} \]\] \|\| printf %s "-beta \$\{SRCDS_BETAID\}" \)`;
const BETA_PASSWORD_SWITCH = String.raw`\$\( \[\[ -z \$\{SRCDS_BETAPASS\} \]\] \|\| printf %s "-betapassword \$\{SRCDS_BETAPASS\}" \)`;
const TRAILING_COMMENT = String.raw`(?:\s+#.*)?`;

/**
 * The one line of the script that installs the game. Capture 1 is the
 * login, capture 2 the app id (`${SRCDS_APPID}` or digits).
 */
const STEAMCMD_LINE = new RegExp(
	String.raw`^\./steamcmd\.sh \+force_install_dir /mnt/server \+login (anonymous|\$\{STEAM_USER\} \$\{STEAM_PASS\} \$\{STEAM_AUTH\})(?: ${WINDOWS_SWITCH})? \+app_update (\$\{SRCDS_APPID\}|\d{1,10})(?: ${BETA_SWITCH})?(?: ${BETA_PASSWORD_SWITCH})?(?: \$\{INSTALL_FLAGS\})? validate \+quit${TRAILING_COMMENT}$`
);

/**
 * Every other line the standard script may have. A line that matches none
 * of these (and is not blank or a comment) makes the script non-standard.
 */
const STANDARD_LINES: readonly RegExp[] = [
	/^if \[\[ "\$\{STEAM_USER\}" == "" \]\] \|\| \[\[ "\$\{STEAM_PASS\}" == "" \]\]; then$/,
	/^else$/,
	/^fi$/,
	/^echo(?: -e)? "(?:[^"$`\\]|\\n|\$\{STEAM_USER\})*"$/,
	/^STEAM_USER=anonymous$/,
	/^STEAM_PASS=""$/,
	/^STEAM_AUTH=""$/,
	/^cd \/tmp$/,
	/^cd \/mnt\/server\/steamcmd$/,
	// Folders below the server folder only; no `.` or `..` segment.
	new RegExp(
		String.raw`^mkdir -p /mnt/server(?:/(?!\.{1,2}(?:/|\s|$))[A-Za-z0-9_.-]+)*${TRAILING_COMMENT}$`
	),
	/^curl -sSL -o steamcmd\.tar\.gz https:\/\/steamcdn-a\.akamaihd\.net\/client\/installer\/steamcmd_linux\.tar\.gz$/,
	/^tar -xzvf steamcmd\.tar\.gz -C \/mnt\/server\/steamcmd$/,
	/^chown -R root:root \/mnt$/,
	/^export HOME=\/mnt\/server$/,
	/^cp -v linux(?:32|64)\/steamclient\.so \.\.\/\.steam\/sdk(?:32|64)\/steamclient\.so$/,
];

const LINE_BREAK = /\r?\n/;

export interface InstallScriptCheck {
	/** The app id as the script names it: digits, or `${SRCDS_APPID}`. */
	appId: string | null;
	/** Whether the login is the anonymous one or the `STEAM_USER` switch. */
	login: string | null;
	/** Why the script is not the standard one. Empty when it is. */
	reasons: string[];
}

/**
 * Whether an install script is the standard SteamCMD one. Every line must
 * be blank, a comment, the install line or one of the known lines. Line
 * numbers are reported, never the text of the script.
 */
export function checkInstallScript(script: string): InstallScriptCheck {
	const reasons: string[] = [];
	let appId: string | null = null;
	let login: string | null = null;
	let installLines = 0;
	const unknown: number[] = [];
	for (const [index, raw] of script.split(LINE_BREAK).entries()) {
		const line = raw.trim();
		if (line === "" || line.startsWith("#")) {
			continue;
		}
		const install = STEAMCMD_LINE.exec(line);
		if (install) {
			installLines += 1;
			login = install[1] ?? null;
			appId = install[2] ?? null;
			continue;
		}
		if (!STANDARD_LINES.some((pattern) => pattern.test(line))) {
			unknown.push(index + 1);
		}
	}
	if (installLines !== 1) {
		reasons.push(
			`the install script has ${installLines} standard SteamCMD install lines, expected exactly 1`
		);
	}
	if (unknown.length > 0) {
		reasons.push(
			`the install script has steps outside the standard SteamCMD pattern (script lines ${unknown.join(", ")})`
		);
	}
	return { appId, login, reasons };
}
