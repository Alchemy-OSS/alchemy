# Wine runner: the image behind every game template whose runtime is of kind
# "steam" with "platform": "windows". It is the steam runner
# (infra/images/steam-runner) plus Wine and a virtual display (Xvfb), and it
# starts with the same entrypoint and the same environment contract. The
# entrypoint reads the platform from /etc/alchemy-runner-platform (written
# below, owned by root), downloads the Windows build of the server with
# SteamCMD (+@sSteamCmdForcePlatformType windows), makes the Wine prefix in
# /data/.wine at the first start and runs the launch line under Wine.
#
# Like the steam runner it runs as uid 1000, adds no setuid helper and needs
# no capability: it works under --cap-drop ALL and no-new-privileges. Xvfb
# runs as uid 1000 too, on a local socket in /tmp (no TCP).
#
# Build (from this folder), after the steam runner, with both bases pinned by
# digest:
#   docker build \
#     --build-arg STEAM_RUNNER_IMAGE=<registry>/steam-runner@sha256:<digest> \
#     -t <registry>/wine-runner:<tag> .

ARG STEAM_RUNNER_IMAGE
FROM ${STEAM_RUNNER_IMAGE}

USER 0:0
ENV DEBIAN_FRONTEND=noninteractive

# wine64 runs 64 bit Windows servers, wine32 (i386) the 32 bit ones. xvfb is
# the virtual display. Debian names the Wine programs after its release
# channel (wine-stable in bookworm, wine in later releases); the links in
# /usr/local/bin give the entrypoint one fixed path. The setuid and setgid
# bits are taken off every file in the image afterwards, so no package brings
# a way to gain privileges.
RUN apt-get update \
	&& apt-get install -y --no-install-recommends \
		wine \
		wine32:i386 \
		wine64 \
		xvfb \
	&& rm -rf /var/lib/apt/lists/* \
	&& for name in wine wineserver; do \
		found=; \
		for candidate in "/usr/bin/$name" "/usr/bin/$name-stable" "/usr/lib/wine/$name"; do \
			if [ -z "$found" ] && [ -x "$candidate" ]; then found="$candidate"; fi; \
		done; \
		if [ -z "$found" ]; then echo "no $name program in the Wine packages" >&2; exit 1; fi; \
		ln -s "$found" "/usr/local/bin/$name"; \
	done \
	&& find / -xdev -perm /6000 -type f -exec chmod ug-s {} + \
	&& printf 'windows\n' > /etc/alchemy-runner-platform \
	&& chmod 0444 /etc/alchemy-runner-platform

USER 1000:1000
