#!/bin/sh
# Steam runner entrypoint: the start of every game template of kind "steam".
#
# NOT REVIEWED BY SECURITY YET. Never run on a customer VM before that.
#
# What it does, as the non-root user of the image (uid 1000), with no
# capability and no way to gain one:
#
#   1. checks its inputs,
#   2. when SteamCMD is not on the data disk yet, downloads it from Valve
#      into /data/.steamcmd (the image holds no SteamCMD: we do not
#      redistribute it, every server fetches its own copy from Valve),
#   3. downloads or updates the dedicated server with SteamCMD (anonymous
#      login) into the data folder /data,
#   4. starts the game with the launch line it was given, as a list of
#      arguments, and passes the stop signal on to the game.
#
# Inputs (env, all written by the control plane from a checked template, see
# packages/shared/src/game-template-runner.ts and game-template-launch.ts):
#
#   ALCHEMY_STEAM_APP_ID   Steam app id of the dedicated server, digits only
#   ALCHEMY_STEAM_BETA     optional beta branch
#   ALCHEMY_LAUNCH         the launch line, ONE ARGUMENT PER LINE
#   ALCHEMY_STOP_SIGNAL    TERM (default) or INT
#   ALCHEMY_WORKDIR        optional folder inside /data to start the game from
#
# Rules this file keeps, because a customer can type the values that end up
# in ALCHEMY_LAUNCH:
#
#   - There is no eval, no "sh -c" and no backtick or $( ) around a value.
#   - Every expansion of a value is inside double quotes, so the shell never
#     splits a value into words and never expands a glob in it.
#   - The launch line is read line by line into the argument list ("$@") and
#     started with exec "$@". One line is one argument, whatever is in it.
#   - Values are checked again here even though the control plane checked
#     them, so a mistake there does not become a command here.
#
# What it does not protect: the data folder belongs to the customer, who can
# change every file in it (the game, SteamCMD, a library). Code from there
# runs as uid 1000 inside this container and nowhere else. The limit of what
# it can reach is the container the agent builds (all capabilities dropped,
# no-new-privileges, its own network), not this script.
#
# POSIX sh only (the image runs it with dash). Checked with `sh -n`. It has
# not been run in a container yet.

set -eu

DATA_DIR=/data
# SteamCMD lives on the data disk, next to the game. It updates itself there.
STEAMCMD_DIR=/data/.steamcmd
# Where a download is unpacked before it is moved into place.
STEAMCMD_STAGING=/data/.steamcmd.download
# Valve's own address of the SteamCMD archive, HTTPS only, no redirect
# followed. It is the address Valve's developer wiki names (read 28 Nov 2026).
STEAMCMD_URL='https://client-update.steamstatic.com/installer/steamcmd_linux.tar.gz'
# SHA-256 of that archive as Valve served it on 29 Nov 2026 (2428561 bytes,
# Last-Modified 5 Jan 2018). Valve publishes no checksum, so this one was
# measured by us. A download with other bytes is refused: when Valve
# replaces the file, this line needs a new value and the image a new build.
STEAMCMD_SHA256='cebf0046bfd08cf45da6bc094ae47aa39ebf4155e5ede41373b579b8f1071e7c'
# Largest archive that is accepted (the real one has about 2.4 MB).
STEAMCMD_MAX_BYTES=67108864

fail() {
	printf 'steam-runner: %s\n' "$1" >&2
	exit 64
}

note() {
	printf 'steam-runner: %s\n' "$1"
}

# The loader path a template sets is for the game. The tools this script
# starts itself (curl, tar, SteamCMD) run without it.
game_library_path="${LD_LIBRARY_PATH-}"
game_library_path_set="${LD_LIBRARY_PATH+yes}"
unset LD_LIBRARY_PATH

# --- 1. inputs -------------------------------------------------------------

app_id="${ALCHEMY_STEAM_APP_ID:-}"
beta="${ALCHEMY_STEAM_BETA:-}"
launch="${ALCHEMY_LAUNCH:-}"
stop_signal="${ALCHEMY_STOP_SIGNAL:-TERM}"
workdir="${ALCHEMY_WORKDIR:-}"

case "$app_id" in
	'' | *[!0-9]*) fail "ALCHEMY_STEAM_APP_ID must be digits only" ;;
esac
if [ "${#app_id}" -gt 10 ]; then
	fail "ALCHEMY_STEAM_APP_ID is too long"
fi

case "$beta" in
	*[!A-Za-z0-9_.-]*) fail "ALCHEMY_STEAM_BETA has a character that is not allowed" ;;
esac

case "$stop_signal" in
	TERM | INT) ;;
	*) fail "ALCHEMY_STOP_SIGNAL must be TERM or INT" ;;
esac

case "$workdir" in
	/* | .* | */.* | *[!A-Za-z0-9_.+/-]*) fail "ALCHEMY_WORKDIR must be a plain folder inside the data folder" ;;
esac

if [ -z "$launch" ]; then
	fail "ALCHEMY_LAUNCH is empty"
fi

if [ "$(id -u)" = "0" ]; then
	fail "refusing to run as root"
fi

# The data folder must belong to this user before the first start. The
# runner has no CHOWN capability and does not want one.
if [ ! -d "$DATA_DIR" ] || [ ! -w "$DATA_DIR" ]; then
	fail "the data folder $DATA_DIR is not writable by uid $(id -u). The agent must hand the folder to the game's file owner before the first start."
fi

# SteamCMD and the game keep what they write under their home folder. The
# home is the data folder, so all of it lands on the customer's Volume and
# in the backups, and nothing is lost when the container is made again.
HOME="$DATA_DIR"
export HOME

# --- 2. SteamCMD itself -------------------------------------------------------

# Throws the staging folder away and stops. Nothing of a failed download is
# kept, so the next start begins from nothing.
download_failed() {
	rm -rf "$STEAMCMD_STAGING"
	fail "$1"
}

# Downloads SteamCMD from Valve into the staging folder, checks it, unpacks
# it there and only then moves it to its place. The move is one rename on
# one disk. So $STEAMCMD_DIR either does not exist or holds a complete,
# checked copy: a download that was cut off can never be started.
install_steamcmd() {
	note "SteamCMD is not on the data disk yet, downloading it from Valve"
	rm -rf "$STEAMCMD_STAGING"
	# No -p: when something puts the folder back in between, stop.
	mkdir "$STEAMCMD_STAGING" || fail "could not make the folder for the SteamCMD download"
	archive="$STEAMCMD_STAGING/steamcmd_linux.tar.gz"
	unpacked="$STEAMCMD_STAGING/steamcmd"

	# -q comes first: curl then reads no .curlrc (the home folder is the
	# customer's). HTTPS only, TLS 1.2 or newer, no redirect, a size limit
	# and a time limit. --fail makes an HTTP error a failure.
	if ! curl -q --fail --silent --show-error \
		--proto '=https' --tlsv1.2 --max-redirs 0 \
		--connect-timeout 30 --max-time 600 \
		--max-filesize "$STEAMCMD_MAX_BYTES" \
		--output "$archive" "$STEAMCMD_URL"; then
		download_failed "could not download SteamCMD from Valve"
	fi

	if ! printf '%s  %s\n' "$STEAMCMD_SHA256" "$archive" | sha256sum --check --status -; then
		download_failed "the SteamCMD download does not have the expected checksum, it was not unpacked"
	fi

	mkdir "$unpacked" || download_failed "could not make the folder to unpack SteamCMD"
	# Files keep the user of this process, and tar refuses a member that
	# would land outside the folder.
	if ! tar -xzf "$archive" -C "$unpacked" --no-same-owner --no-same-permissions; then
		download_failed "could not unpack the SteamCMD download"
	fi
	if [ ! -f "$unpacked/steamcmd.sh" ] || [ ! -f "$unpacked/linux32/steamcmd" ]; then
		download_failed "the SteamCMD download does not hold SteamCMD"
	fi

	rm -f "$archive"
	mv "$unpacked" "$STEAMCMD_DIR" || download_failed "could not move SteamCMD into place"
	rmdir "$STEAMCMD_STAGING" || true
	unset archive unpacked
}

if [ ! -f "$STEAMCMD_DIR/steamcmd.sh" ]; then
	if [ -e "$STEAMCMD_DIR" ]; then
		fail "$STEAMCMD_DIR exists but holds no SteamCMD. Delete that folder and start again."
	fi
	install_steamcmd
fi

# --- 3. install or update the game --------------------------------------------

installed=no
if [ -f "$DATA_DIR/steamapps/appmanifest_${app_id}.acf" ]; then
	installed=yes
fi

# SteamCMD arguments as a list. "validate" only on the first install: on
# later starts it would put back game files the customer has changed.
set -- +force_install_dir "$DATA_DIR" +login anonymous +app_update "$app_id"
if [ -n "$beta" ]; then
	set -- "$@" -beta "$beta"
fi
if [ "$installed" = "no" ]; then
	set -- "$@" validate
fi
set -- "$@" +quit

note "SteamCMD: app $app_id (installed before: $installed)"
# SteamCMD never reads the game's console input.
if ! "$STEAMCMD_DIR/steamcmd.sh" "$@" </dev/null; then
	note "SteamCMD failed, trying once more"
	if ! "$STEAMCMD_DIR/steamcmd.sh" "$@" </dev/null; then
		if [ "$installed" = "no" ]; then
			fail "SteamCMD could not download app $app_id"
		fi
		note "SteamCMD could not update app $app_id, starting the version that is installed"
	fi
fi

# Steam game servers look for steamclient.so below their home folder. A
# copy that is there already (or is the same file) is left alone.
for bits in 32 64; do
	library="$STEAMCMD_DIR/linux${bits}/steamclient.so"
	if [ -f "$library" ]; then
		mkdir -p "$DATA_DIR/.steam/sdk${bits}" || true
		target="$DATA_DIR/.steam/sdk${bits}/steamclient.so"
		if ! cmp -s "$library" "$target"; then
			cp -f "$library" "$target" || note "could not copy steamclient.so (${bits} bit)"
		fi
	fi
done

# --- 4. the launch line ------------------------------------------------------

# One line is one argument. IFS is empty and read has -r, so nothing is
# split, trimmed or unescaped. The here-document expands $launch once; the
# text it expands to is not read again as shell code.
set --
while IFS= read -r line || [ -n "$line" ]; do
	if [ -z "$line" ]; then
		fail "ALCHEMY_LAUNCH has an empty line"
	fi
	set -- "$@" "$line"
done <<EOF
$launch
EOF

if [ "$#" -lt 1 ]; then
	fail "ALCHEMY_LAUNCH has no argument"
fi

# The program is a file below the data folder: ./name, never an absolute
# path and never a path with a hidden or parent segment.
case "$1" in
	./.* | */.* | *[!A-Za-z0-9_.+/-]*) fail "the program of the launch line must be a plain path inside the data folder" ;;
	./?*) ;;
	*) fail "the program of the launch line must start with ./" ;;
esac

cd "$DATA_DIR"
if [ -n "$workdir" ]; then
	cd "$DATA_DIR/$workdir" || fail "the folder $workdir does not exist in the data folder"
fi
if [ ! -f "$1" ]; then
	fail "the program $1 was not found after the download"
fi

# The game gets its loader path back, and not the runner's own variables.
if [ "$game_library_path_set" = "yes" ]; then
	LD_LIBRARY_PATH="$game_library_path"
	export LD_LIBRARY_PATH
fi
unset ALCHEMY_LAUNCH ALCHEMY_STEAM_APP_ID ALCHEMY_STEAM_BETA ALCHEMY_STOP_SIGNAL ALCHEMY_WORKDIR
unset app_id beta launch workdir installed bits line library target
unset game_library_path game_library_path_set

# --- 5. start ----------------------------------------------------------------

# SIGTERM games: the game replaces this shell, so tini passes the stop
# signal straight to it.
if [ "$stop_signal" = "TERM" ]; then
	exec "$@"
fi

# SIGINT games (they save on Ctrl+C): this shell stays, and turns the stop
# signal it gets into SIGINT for the game. The trap is set before the game
# starts, so a stop that comes early is not lost on the shell's default.
child=
pass_stop_on() {
	if [ -n "$child" ]; then
		kill -INT "$child" 2>/dev/null || true
	fi
}
trap pass_stop_on TERM INT

# A shell without job control starts a background command with SIGINT
# ignored, so the game is started through "env --default-signal=INT"
# (coreutils), which puts the default back before it becomes the game. The
# game keeps the console input through descriptor 3.
exec 3<&0
env --default-signal=INT "$@" <&3 3<&- &
child=$!
exec 3<&-

status=0
while :; do
	if wait "$child"; then
		status=0
	else
		status=$?
	fi
	# wait also returns when a trapped signal arrives; go on while the game runs.
	if ! kill -0 "$child" 2>/dev/null; then
		break
	fi
done
exit "$status"
