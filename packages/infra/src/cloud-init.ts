/**
 * Cloud-init user data for game VMs, the control-plane VM and the
 * per-location waker VMs.
 *
 * Alchemy composes `userData` with its own bootstrap (which installs Node 26
 * for `Hetzner.Service`) into a multipart document; the bootstrap runs first.
 * `Hetzner.Service` deploys wait for `cloud-init status --wait`, so anything
 * here finishes before the agent unit is first started — long, optional work
 * (image pre-pull) is detached with `systemd-run` so it does not block.
 *
 * Supply chain (v3 H5): nothing is piped from the network into a shell.
 * Docker and Caddy come from their apt repositories, whose signing keys are
 * checked against pinned fingerprints before apt trusts them; Bun comes from
 * a pinned release zip checked against a pinned SHA-256.
 *
 * Golden image fast path (v5 H2): the game VM script checks what is already
 * installed (dpkg-query, `command -v`, the pinned Bun version, the image by
 * digest) and skips apt, the Docker restart and the pre-pull when a VM was
 * made from the snapshot that ./golden-image.ts bakes. The control-plane and
 * waker scripts are unchanged byte for byte (a change would replace them).
 *
 * NOTE: user data only runs on first boot and changing it REPLACES the
 * Server. For game VMs that is harmless (the VM is disposable, data lives on
 * the Volume), but keep the output deterministic for a given input.
 */

import { isDigestPinnedImage } from "@alchemy/shared/games";

import {
	APT_BASE_SECTION,
	BASE_PACKAGES,
	indent,
	PACKAGES_MISSING_FUNCTION,
	scriptPreamble,
	shellQuote,
} from "./boot-shell";
import { egressSection, IPV4_ADDRESS } from "./egress-policy";

const DOCKER_IMAGE = /^[a-z0-9][a-z0-9._/:@-]{0,254}$/i;
/** One OpenSSH public key line: `<type> <base64> [comment]`, printable ASCII only. */
const SSH_PUBLIC_KEY =
	/^(?:ssh-[a-z0-9-]+|ecdsa-sha2-[a-z0-9-]+|sk-[a-z0-9@.-]+) [A-Za-z0-9+/=]+(?: [\x20-\x7e]*)?$/;
const AUTHORIZED_KEYS_DELIMITER = "ALCHEMY_AUTHORIZED_KEYS";

/** Bun release installed on every VM (matches the repo's `packageManager`). */
export const BUN_VERSION = "1.4.5";
/** SHA-256 of the official `bun-linux-<arch>.zip` assets of {@link BUN_VERSION}. */
export const BUN_SHA256 = {
	aarch64: "18656a3bf0ea5641f5796ae4213b75255579a70a0fded2f337933785568cdf84",
	x64: "94559b3b528995a49452f9f2404cec74f2efd7d06e0a000a8cd214b02c3666eb",
} as const;
/**
 * Installer written to every VM by cloud-init. The agent and waker
 * launchers run it when Bun is missing instead of `curl | bash`.
 */
export const BUN_INSTALLER_PATH = "/usr/local/sbin/alchemy-install-bun";

/** Primary key fingerprints of the apt repositories the VMs trust. */
export const APT_KEY_FINGERPRINTS = {
	caddy: "65760C51EDEA2017CEA2CA15155B6D79CA56EA34",
	docker: "9DC858229FC7DD38854AE2D88D81803C0EBFCD88",
} as const;

const SSHD_SECTION = `# Key-only SSH (Hetzner already disables passwords when keys are injected;
# make it explicit).
mkdir -p /etc/ssh/sshd_config.d
cat > /etc/ssh/sshd_config.d/60-alchemy.conf <<'SSHD'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
SSHD
systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || true
`;

const COMMON_HEADER = `${scriptPreamble("first-boot setup")}${SSHD_SECTION}${APT_BASE_SECTION}`;

/**
 * Game VM base packages, fast path (v5 H2): apt runs only when one of
 * {@link BASE_PACKAGES} is missing, so a VM made from the golden image skips
 * `apt-get update` and the install.
 */
export const GAME_APT_SECTION = `
${PACKAGES_MISSING_FUNCTION}
if [ -n "$(packages_missing ${BASE_PACKAGES.join(" ")})" ]; then${indent(APT_BASE_SECTION)}else
  log "base packages already installed; skipping apt-get"
fi
`;

const GAME_HEADER = `${scriptPreamble("first-boot setup")}${SSHD_SECTION}${GAME_APT_SECTION}`;

/** Netplan file that keeps the Floating IP on the interface across reboots. */
export const FLOATING_IP_NETPLAN_PATH =
	"/etc/netplan/60-alchemy-floating-ip.yaml";

/**
 * v6 M2: put the Floating IP on the primary interface without a network
 * blip. `ip addr replace` takes effect at once (and is idempotent); the
 * netplan file (networkd renderer) only persists it for the next boot, so
 * this runs `netplan generate` and never applies netplan to the live
 * system, which would restart systemd-networkd and drop every connection,
 * the agent tunnel included.
 */
const floatingIpSection = (ipv4: string): string => {
	if (!IPV4_ADDRESS.test(ipv4)) {
		throw new Error(`Invalid floating IPv4 "${ipv4}"`);
	}
	return `
# Stable public address: configure the Hetzner Floating IP on the primary
# interface (Hetzner routes it to this VM once the assignment exists). It is
# added live first; the netplan file only makes it survive a reboot.
FLOATING_IPV4=${shellQuote(ipv4)}
IFACE="$(ip -o -4 route show to default | awk '{print $5; exit}')"
IFACE="\${IFACE:-eth0}"
if ip addr replace "\${FLOATING_IPV4}/32" dev "$IFACE"; then
  log "floating IP \${FLOATING_IPV4} configured on $IFACE"
else
  log "could not add the floating IP \${FLOATING_IPV4} to $IFACE"
fi
cat > ${FLOATING_IP_NETPLAN_PATH} <<NETPLAN
network:
  version: 2
  renderer: networkd
  ethernets:
    \${IFACE}:
      addresses:
        - \${FLOATING_IPV4}/32
NETPLAN
chmod 600 ${FLOATING_IP_NETPLAN_PATH}
# Only render the networkd config for the next boot: applying netplan live
# would restart networkd and briefly drop every connection.
if ! netplan generate; then
  log "netplan generate failed; the floating IP stays configured until the next reboot only"
fi
`;
};

/**
 * Operator break-glass keys (GS_SSH_KEYS) go straight into root's
 * authorized_keys instead of being Hetzner SSH keys: Hetzner keys are unique
 * per fingerprint per project, so one key cannot be owned by every
 * per-server stage.
 */
const authorizedKeysSection = (keys: readonly string[]): string => {
	if (keys.length === 0) {
		return "";
	}
	for (const key of keys) {
		if (!SSH_PUBLIC_KEY.test(key) || key.includes(AUTHORIZED_KEYS_DELIMITER)) {
			throw new Error(`Refusing to embed invalid SSH public key "${key}"`);
		}
	}
	return `
# Operator break-glass SSH keys.
install -d -m 700 /root/.ssh
cat >> /root/.ssh/authorized_keys <<'${AUTHORIZED_KEYS_DELIMITER}'
${keys.join("\n")}
${AUTHORIZED_KEYS_DELIMITER}
chmod 600 /root/.ssh/authorized_keys
`;
};

/**
 * `/usr/local/sbin/alchemy-install-bun`: installs Bun {@link BUN_VERSION}
 * from the pinned release zip, verified against {@link BUN_SHA256}. A no-op
 * when that version is already installed.
 */
export const bunInstallerScript = (): string => `#!/bin/sh
# Installs Bun ${BUN_VERSION} from its pinned release zip (SHA-256 checked).
set -eu
BUN_VERSION=${BUN_VERSION}
case "$(uname -m)" in
  x86_64 | amd64) ARCH=x64; SHA256=${BUN_SHA256.x64} ;;
  aarch64 | arm64) ARCH=aarch64; SHA256=${BUN_SHA256.aarch64} ;;
  *) echo "alchemy-install-bun: unsupported architecture $(uname -m)" >&2; exit 1 ;;
esac
if [ -x /usr/local/bin/bun ] && [ "$(/usr/local/bin/bun --version 2>/dev/null || true)" = "$BUN_VERSION" ]; then
  exit 0
fi
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
curl -fsSL --proto '=https' --tlsv1.2 --retry 5 --retry-delay 5 -o "$TMP/bun.zip" \\
  "https://github.com/oven-sh/bun/releases/download/bun-v$BUN_VERSION/bun-linux-$ARCH.zip"
echo "$SHA256  $TMP/bun.zip" | sha256sum -c - >/dev/null
unzip -q "$TMP/bun.zip" -d "$TMP"
install -m 755 "$TMP/bun-linux-$ARCH/bun" /usr/local/bin/bun.new
mv -f /usr/local/bin/bun.new /usr/local/bin/bun
ln -sf bun /usr/local/bin/bunx
echo "alchemy-install-bun: installed bun $BUN_VERSION ($ARCH)"
`;

export const BUN_SECTION = `
# Bun (pinned release zip, SHA-256 checked; nothing is piped into a shell).
cat > ${BUN_INSTALLER_PATH} <<'BUNINSTALLER'
${bunInstallerScript()}BUNINSTALLER
chmod 755 ${BUN_INSTALLER_PATH}
retry ${BUN_INSTALLER_PATH}
`;

export interface DockerDaemonOptions {
	/** v3 H2 phase 2 (`GS_USERNS_REMAP=1`): remap container root to `dockremap`. Off by default. */
	readonly usernsRemap?: boolean;
}

/** `/etc/docker/daemon.json` of a game VM. */
export const dockerDaemonConfig = (
	options: DockerDaemonOptions = {}
): Record<string, unknown> => ({
	icc: false,
	"live-restore": true,
	"log-driver": "json-file",
	"log-opts": { "max-file": "3", "max-size": "20m" },
	"no-new-privileges": true,
	...(options.usernsRemap ? { "userns-remap": "default" } : {}),
});

/** Path of the Docker daemon config on every game VM. */
export const DOCKER_DAEMON_JSON_PATH = "/etc/docker/daemon.json";

/**
 * Docker on a game VM (and in the golden image bake). The daemon settings
 * are compared with the file already on disk: Docker restarts only when
 * they changed, so a VM made from the golden image (same settings, Docker
 * already running) does not restart it.
 */
export const dockerSection = (options: DockerDaemonOptions): string => `
# Docker daemon settings are written before the engine is installed, so its
# first start already uses them: no new privileges, no inter-container
# traffic on the default bridge, bounded json-file logs, live restore.
mkdir -p /etc/docker
cat > ${DOCKER_DAEMON_JSON_PATH}.alchemy <<'DOCKERD'
${JSON.stringify(dockerDaemonConfig(options), null, 2)}
DOCKERD
DOCKERD_CHANGED=1
if cmp -s ${DOCKER_DAEMON_JSON_PATH}.alchemy ${DOCKER_DAEMON_JSON_PATH}; then
  DOCKERD_CHANGED=0
  rm -f ${DOCKER_DAEMON_JSON_PATH}.alchemy
else
  mv -f ${DOCKER_DAEMON_JSON_PATH}.alchemy ${DOCKER_DAEMON_JSON_PATH}
fi

# Docker Engine from Docker's apt repository (signing key pinned), falling
# back to Ubuntu's docker.io (signed by the Ubuntu archive).
if ! command -v docker >/dev/null 2>&1; then
  if add_apt_key https://download.docker.com/linux/ubuntu/gpg ${APT_KEY_FINGERPRINTS.docker} /etc/apt/keyrings/docker.gpg; then
    . /etc/os-release
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu $VERSION_CODENAME stable" > /etc/apt/sources.list.d/docker.list
    retry apt-get -o DPkg::Lock::Timeout=600 update || true
    apt_install docker-ce docker-ce-cli containerd.io || log "docker-ce install failed"
  fi
  if ! command -v docker >/dev/null 2>&1; then
    log "installing docker.io from the Ubuntu archive"
    apt_install docker.io
  fi
fi
systemctl enable docker >/dev/null 2>&1 || true
if [ "$DOCKERD_CHANGED" = 1 ]; then
  systemctl restart docker || systemctl start docker || true
else
  log "docker settings unchanged; not restarting docker"
  systemctl start docker || true
fi
`;

const GAME_TUNING_SECTION = `
# Network buffers for UDP-heavy game traffic.
cat > /etc/sysctl.d/60-alchemy-game.conf <<'SYSCTL'
net.core.rmem_max = 26214400
net.core.wmem_max = 26214400
net.core.rmem_default = 1048576
net.core.wmem_default = 1048576
net.core.netdev_max_backlog = 5000
vm.swappiness = 10
SYSCTL
sysctl --system >/dev/null 2>&1 || true
mkdir -p /var/lib/alchemy-agent
chmod 700 /var/lib/alchemy-agent
`;

/** The image reference, refused unless it is a plain Docker image name. */
export const checkedDockerImage = (image: string): string => {
	if (!DOCKER_IMAGE.test(image)) {
		throw new Error(`Refusing to embed suspicious docker image "${image}"`);
	}
	return image;
};

const prepullSection = (image: string): string => {
	const prepull = `systemd-run --unit=alchemy-prepull --collect --no-block /bin/sh -c ${shellQuote(
		`for i in 1 2 3 4 5; do docker pull ${checkedDockerImage(image)} && exit 0; sleep 15; done; exit 1`
	)} || (docker pull ${shellQuote(image)} >/dev/null 2>&1 &)
`;
	if (!isDigestPinnedImage(image)) {
		return `
# Pre-pull the game image in the background so the first start is fast. The
# agent pulls again on start (a no-op when this already finished).
${prepull}`;
	}
	return `
# Pre-pull the game image in the background so the first start is fast. A
# digest names the content, so an image already on disk (the golden image
# bakes the catalog images) is not pulled again, here or by the agent.
if docker image inspect ${shellQuote(image)} >/dev/null 2>&1; then
  log "game image already present; not pulling it"
else
${indent(prepull)}fi
`;
};

export interface GameUserDataOptions extends DockerDaemonOptions {
	/** `GS_ALLOW_SMTP=1`: let the container open outbound SMTP connections. */
	readonly allowSmtp?: boolean;
	/** Operator public keys appended to root's authorized_keys. */
	readonly authorizedKeys?: readonly string[];
	/**
	 * Floating IPv4 (Static IP add-on): configured on the primary interface
	 * and, v6 H1, the source address of game egress.
	 */
	readonly floatingIpv4?: string;
	/** Docker image of the game, pre-pulled in the background. */
	readonly image: string;
}

/**
 * First-boot script for a customer game VM. The same script serves the stock
 * Ubuntu image and the golden image: every install step checks first.
 */
export const gameServerUserData = (options: GameUserDataOptions): string =>
	[
		GAME_HEADER,
		authorizedKeysSection(options.authorizedKeys ?? []),
		// The Floating IP is on the interface before alchemy-egress first runs,
		// so its SNAT rule (v6 H1) can be installed right away.
		options.floatingIpv4 ? floatingIpSection(options.floatingIpv4) : "",
		dockerSection(options),
		egressSection({
			allowSmtp: options.allowSmtp,
			snatIpv4: options.floatingIpv4,
		}),
		BUN_SECTION,
		GAME_TUNING_SECTION,
		prepullSection(options.image),
		`\nlog "first-boot setup finished"\n`,
	].join("");

/**
 * First-boot base of a node VM outside Hetzner (Azure nodes,
 * ./azure-node-boot.ts): the game VM script without the Floating IP and the
 * image pre-pull. The caller appends how its agent is installed.
 */
export const nodeBaseUserData = (
	options: Omit<GameUserDataOptions, "floatingIpv4" | "image">
): string =>
	[
		GAME_HEADER,
		authorizedKeysSection(options.authorizedKeys ?? []),
		dockerSection(options),
		egressSection({ allowSmtp: options.allowSmtp }),
		BUN_SECTION,
		GAME_TUNING_SECTION,
	].join("");

/** First-boot script for the control-plane VM (git, Bun, Caddy). */
export const controlPlaneUserData = (): string =>
	[
		COMMON_HEADER,
		`
apt_install git build-essential openssh-client debian-keyring debian-archive-keyring apt-transport-https

# Bun (the API server + the alchemy CLI it spawns run on Bun).
${BUN_SECTION}
# Caddy (automatic TLS reverse proxy) from its apt repository (signing key
# pinned). The platform supervisor writes /etc/caddy/Caddyfile and reloads
# it on every deploy.
if ! command -v caddy >/dev/null 2>&1; then
  if add_apt_key https://dl.cloudsmith.io/public/caddy/stable/gpg.key ${APT_KEY_FINGERPRINTS.caddy} /usr/share/keyrings/caddy-stable-archive-keyring.gpg; then
    echo "deb [signed-by=/usr/share/keyrings/caddy-stable-archive-keyring.gpg] https://dl.cloudsmith.io/public/caddy/stable/deb/debian any-version main" > /etc/apt/sources.list.d/caddy-stable.list
    retry apt-get -o DPkg::Lock::Timeout=600 update
    apt_install caddy
  fi
fi
systemctl enable --now caddy || true

log "control plane first-boot setup finished"
`,
	].join("");

/**
 * First-boot script for a waker VM (Bun only, no Docker). The waker adds
 * the Floating IPs routed to it with `ip addr add` and binds one UDP socket
 * per Floating IP, so `ip_nonlocal_bind` lets it bind an address a moment
 * before it is on the interface. The UDP buffers absorb bursts of server
 * browser queries.
 */
export const wakerUserData = (
	options: { authorizedKeys?: readonly string[] } = {}
): string =>
	[
		COMMON_HEADER,
		authorizedKeysSection(options.authorizedKeys ?? []),
		BUN_SECTION,
		`
# Wake-on-connect listener tuning.
cat > /etc/sysctl.d/60-alchemy-waker.conf <<'SYSCTL'
net.ipv4.ip_nonlocal_bind = 1
net.core.rmem_max = 8388608
net.core.rmem_default = 1048576
net.core.netdev_max_backlog = 5000
net.ipv4.tcp_syncookies = 1
SYSCTL
sysctl --system >/dev/null 2>&1 || true

log "waker first-boot setup finished"
`,
	].join("");
