# Steam runner: the one image behind every game template of kind "steam"
# (packages/shared/src/templates, see packages/shared/src/game-template-runner.ts).
#
# NOT BUILT, NOT PUBLISHED, NOT REVIEWED BY SECURITY YET.
# The catalog points at a placeholder (STEAM_RUNNER_IMAGE_PLACEHOLDER) until
# Infra builds this image, pushes it and writes the real digest there.
#
# What the image is:
#   - Debian slim with tini, curl and the libraries game servers load.
#   - It holds NO SteamCMD. We do not redistribute Valve's program: the
#     entrypoint downloads it from Valve into the data folder at the first
#     start of each server and checks its SHA-256 (see entrypoint.sh).
#   - It runs as uid 1000 (USER below) from the first instruction after the
#     package install. There is no sudo, no su wrapper and no setuid helper
#     of ours, and the agent starts every game container with --cap-drop ALL
#     and no-new-privileges. Game templates of kind "steam" add no
#     capability back.
#   - The entrypoint downloads the dedicated server into /data (the
#     customer's Volume) and starts it. See entrypoint.sh for the rules it
#     keeps.
#
# What Infra has to decide at build time (nothing is invented here):
#   - Pin the base image by digest: build with
#       --build-arg DEBIAN_IMAGE=debian:bookworm-slim@sha256:<digest>
#
# The list of libraries follows what the SteamCMD image of pelican-eggs/yolks
# (MIT) installs for the same game servers, without SteamCMD, its compilers,
# debugger, network tools, Xvfb and rcon client.

ARG DEBIAN_IMAGE=debian:bookworm-slim
FROM ${DEBIAN_IMAGE}

ENV DEBIAN_FRONTEND=noninteractive

# Runtime libraries only. i386 is needed by SteamCMD itself and by 32 bit
# servers (the Source engine). curl fetches SteamCMD from Valve at the first
# start; ca-certificates lets it check Valve's certificate.
RUN dpkg --add-architecture i386 \
	&& apt-get update \
	&& apt-get install -y --no-install-recommends \
		ca-certificates \
		curl \
		lib32gcc-s1 \
		lib32stdc++6 \
		lib32tinfo6 \
		lib32z1 \
		libcurl3-gnutls:i386 \
		libfontconfig1 \
		libncurses5:i386 \
		libsdl2-2.0-0 \
		libsdl2-2.0-0:i386 \
		libtinfo6:i386 \
		locales \
		tini \
		tzdata \
	&& echo "en_US.UTF-8 UTF-8" > /etc/locale.gen \
	&& locale-gen \
	&& rm -rf /var/lib/apt/lists/*

# The game user. Its home is /data, the mount point of the customer's
# Volume: SteamCMD and the games write their saves and caches below $HOME,
# so everything lands on the Volume and in the backups.
RUN groupadd --gid 1000 steam \
	&& useradd --uid 1000 --gid 1000 --no-create-home --home-dir /data --shell /usr/sbin/nologin steam \
	&& mkdir /data \
	&& chown 1000:1000 /data

# Owned by root and read-only for the game user.
COPY --chown=0:0 --chmod=0555 entrypoint.sh /usr/local/bin/steam-runner

# Everything from here on runs as the game user.
USER 1000:1000
ENV HOME=/data \
	USER=steam \
	LANG=en_US.UTF-8 \
	LC_ALL=en_US.UTF-8

WORKDIR /data

# docker stop sends SIGTERM. tini (PID 1) passes it to the entrypoint, which
# is the game itself by then, or turns it into SIGINT for games that save on
# Ctrl+C. No -g: the signal must reach the entrypoint only.
STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/steam-runner"]
