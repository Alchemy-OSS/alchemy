#!/bin/sh
# Keeps the API reachable after the api container restarts without its front proxy (#308).
# edge shares the network of api (network_mode: service:api). Each start of api makes a new network, and an edge that
# kept running stays on the old, dead one. This compares the two networks when api starts and restarts edge if they differ.
# It does nothing in a release: there compose replaces both containers and edge starts after api.
# Runs as root (reads /proc/<pid>/ns/net). Undo: systemctl disable --now alchemy-edge-follow
set -u
API=${API:-alchemy-api-1} EDGE=${EDGE:-alchemy-edge-1}

# The network a container is on right now; fails when the container is not running.
net() {
	pid=$(docker inspect -f '{{.State.Pid}}' "$1" 2>/dev/null) && [ "$pid" -gt 0 ] && readlink "/proc/$pid/ns/net"
}

fix() {
	try=0
	while :; do
		try=$((try + 1))
		if [ "$try" -le 5 ]; then sleep 1; else sleep 10; fi
		# api is down or gone: its next start brings us back here.
		a=$(net "$API") || return 0
		# A release is running: edge still belongs to the old api, or compose made it and starts it itself.
		[ "$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$EDGE" 2>/dev/null)" = "container:$(docker inspect -f '{{.Id}}' "$API" 2>/dev/null)" ] || return 0
		[ "$(docker inspect -f '{{.State.Status}}' "$EDGE" 2>/dev/null)" != created ] || return 0
		[ "$(net "$EDGE")" != "$a" ] || return 0
		echo "edge is not on the network of api, restarting edge (try $try)"
		docker restart -t 1 "$EDGE" >/dev/null || echo "restart of edge failed"
	done
}

# The first line makes one check at the start, after docker events has begun to listen (fix waits a second first).
{
	echo now
	exec docker events --filter "container=$API" --filter event=start --format start
} | while read -r _; do fix; done
exit 1 # docker went away; systemd starts this again together with docker
