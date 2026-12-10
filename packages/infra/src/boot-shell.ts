/**
 * Shell building blocks shared by every script the infra generates: the
 * first-boot scripts (./cloud-init.ts), the golden image bake
 * (./golden-image.ts) and the platform supervisor's runtime installers.
 * Pure string builders; nothing runs on import.
 */

export const shellQuote = (value: string): string =>
	`'${value.replaceAll("'", `'"'"'`)}'`;

const LIST_SEPARATOR = /[,\n]/;

/** The trimmed entries of a comma or newline separated value (GS_SSH_KEYS, CIDR lists). */
export const splitList = (value: string | undefined): string[] =>
	(value ?? "")
		.split(LIST_SEPARATOR)
		.map((item) => item.trim())
		.filter((item) => item.length > 0);

/** Start of every non-empty line. */
const LINE_START = /^(?=.)/gm;

/** A shell snippet indented by two spaces, for the body of an `if`. */
export const indent = (snippet: string): string =>
	snippet.replaceAll(LINE_START, "  ");

/**
 * Shell helpers shared by the first-boot scripts and the platform
 * supervisor's runtime installers: `log`, `retry`, `apt_install` and
 * `add_apt_key <url> <pinned fingerprint> <keyring>`.
 */
export const SHELL_HELPERS = `log() { echo "[alchemy-game-cloud] $*"; }

retry() {
  local n=0
  until "$@"; do
    n=$((n + 1))
    if [ "$n" -ge 5 ]; then
      log "command failed after $n attempts: $*"
      return 1
    fi
    sleep $((n * 5))
  done
}

apt_install() {
  retry apt-get -o DPkg::Lock::Timeout=600 install -y --no-install-recommends "$@"
}

# add_apt_key <url> <pinned primary key fingerprint> <keyring>
# Downloads an armored signing key and installs it as a dearmored keyring
# only when it holds exactly one primary key with the pinned fingerprint.
add_apt_key() {
  local url="$1" pinned="$2" keyring="$3" tmp fprs
  tmp="$(mktemp)"
  if ! retry curl -fsSL --proto '=https' --tlsv1.2 -o "$tmp" "$url"; then
    rm -f "$tmp"
    return 1
  fi
  fprs="$(gpg --batch --show-keys --with-colons "$tmp" 2>/dev/null | awk -F: '$1 == "pub" { want = 1; next } $1 == "fpr" && want { print $10; want = 0 }')"
  if [ "$fprs" != "$pinned" ]; then
    log "refusing the signing key from $url: fingerprint(s) '$fprs' != pinned '$pinned'"
    rm -f "$tmp"
    return 1
  fi
  install -d -m 755 "$(dirname "$keyring")"
  gpg --batch --yes --dearmor -o "$keyring" "$tmp"
  chmod 644 "$keyring"
  rm -f "$tmp"
}
`;

/** Start of every script: bash options, environment and {@link SHELL_HELPERS}. */
export const scriptPreamble = (title: string): string => `#!/bin/bash
# alchemy-game-cloud ${title}
set -uo pipefail
export HOME=/root
export DEBIAN_FRONTEND=noninteractive
${SHELL_HELPERS}
`;

/** Packages every VM installs first (the golden image bakes them in). */
export const BASE_PACKAGES = [
	"ca-certificates",
	"curl",
	"gnupg",
	"jq",
	"tar",
	"zip",
	"unzip",
	"xz-utils",
] as const;

/** `apt-get update`, then {@link BASE_PACKAGES}. */
export const APT_BASE_SECTION = `
retry apt-get -o DPkg::Lock::Timeout=600 update
apt_install ${BASE_PACKAGES.join(" ")}
`;

/**
 * Defines `packages_missing <package>...`, which prints each package dpkg
 * does not report as installed (nothing when all are).
 */
export const PACKAGES_MISSING_FUNCTION = `packages_missing() {
  local pkg
  for pkg in "$@"; do
    if [ "$(dpkg-query -W -f='\${Status}' "$pkg" 2>/dev/null)" != "install ok installed" ]; then
      echo "$pkg"
    fi
  done
}
`;
