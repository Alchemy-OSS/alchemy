#!/usr/bin/env bash
# Tests edge-follow on a throwaway machine with docker and systemd. NEVER on a real server: it stops and kills docker.
#   run.sh <api-alone|api-crash|docker-restart|docker-crash|docker-stop|release>
set -uo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] || { echo "only on a throwaway GitHub runner"; exit 2; }
cd "$(dirname "$0")"
URL=http://127.0.0.1:18111/health
code() { curl -s -o /dev/null -m 2 -w '%{http_code}' $URL || true; }
now() { date +%s%N; }
# Waits up to $1 seconds for a 200; prints how long it took, or "never".
wait200() {
	local s; s=$(now)
	while [ $((($(now) - s) / 1000000000)) -lt "$1" ]; do
		[ "$(code)" = 200 ] && { echo "$((($(now) - s) / 1000000)) ms"; return 0; }
		sleep 0.2
	done
	echo never; return 1
}
fail() { echo "::error::$*"; docker ps -a; sudo journalctl -u docker --no-pager | grep -iE "alchemy|limit|restart|fail" | tail -15; sudo journalctl -u alchemy-edge-follow --no-pager | tail -30; exit 1; }
restarts() { sudo journalctl -u alchemy-edge-follow --no-pager | grep -c 'restarting edge'; }
visitor() { [ "$(curl -s -m 2 -H 'X-Forwarded-For: 203.0.113.7' $URL | cut -d' ' -f2)" = 203.0.113.7 ] || fail "the API does not see the visitor address"; }
install_watcher() {
	sudo install -D -m 755 ../edge-follow.sh /etc/dokploy/alchemy/edge-follow.sh
	sudo install -m 644 ../alchemy-edge-follow.service /etc/systemd/system/
	sudo systemctl daemon-reload && sudo systemctl enable --now alchemy-edge-follow
	sleep 3; systemctl is-active alchemy-edge-follow || fail "the watcher does not run"
}

api_alone() { docker restart alchemy-api-1 >/dev/null; }
# A crash: the process dies by itself, so docker's restart policy starts the container again.
api_crash() { sudo kill -9 "$(docker inspect -f '{{.State.Pid}}' alchemy-api-1)"; sleep 1; }
# docker.service allows 3 starts a minute; reset-failed clears that count, so the test can restart it more often.
docker_restart() { sudo systemctl reset-failed docker; sudo systemctl restart docker || fail "docker does not start: $(sudo journalctl -u docker --no-pager -n 5)"; }
# After a crash of docker itself, docker may leave api stopped. The watcher cannot help there, so the test starts api
# (as a person would) and checks that edge follows.
docker_crash() {
	sudo systemctl reset-failed docker; sudo kill -9 "$(cat /run/docker.pid)"
	for _ in $(seq 1 50); do docker info >/dev/null 2>&1 && break; sleep 0.3; done
	sleep 3; echo "after the crash: api $(docker inspect -f '{{.State.Status}}' alchemy-api-1), edge $(docker inspect -f '{{.State.Status}}' alchemy-edge-1)"
	docker start alchemy-api-1 >/dev/null
}

echo "docker $(docker version -f '{{.Server.Version}}'), compose $(docker compose version --short), $(systemctl --version | head -1)"
docker pull -q python:3-alpine >/dev/null & docker pull -q nginx:stable-alpine >/dev/null & wait
docker tag python:3-alpine alchemy-platform:a; docker tag python:3-alpine alchemy-platform:b
ALCHEMY_TAG=a docker compose up -d 2>&1 | tail -2
wait200 30 || fail "the stack does not start"
visitor

case "$1" in
api-alone | api-crash | docker-restart | docker-crash)
	do=${1//-/_}
	echo "== without the watcher"
	broken=0
	for i in 1 2 3; do
		$do; r=$(wait200 15); echo "$1 $i: $r"
		[ "$r" = never ] && { broken=$((broken + 1)); docker restart -t 1 alchemy-edge-1 >/dev/null; wait200 20 >/dev/null || fail "no recovery by hand"; }
	done
	echo "stayed away $broken of 3 times"
	case "$1" in api-*) [ $broken = 3 ] || fail "the fault did not show without the watcher, so this test proves nothing" ;; esac
	echo "== with the watcher"
	install_watcher
	for i in 1 2 3 4 5; do
		$do; r=$(wait200 45) || fail "$1 $i: still away after 45 s"
		echo "$1 $i: back after $r"; visitor
		sleep 4; [ "$(code)" = 200 ] || fail "$1 $i: away again"
		systemctl is-active -q alchemy-edge-follow || fail "the watcher stopped"
	done
	echo "the watcher restarted edge $(restarts) times"
	;;
docker-stop)
	install_watcher
	sudo systemctl stop docker 2>/dev/null; sleep 20
	systemctl is-active -q docker && fail "docker was stopped on purpose and came back"
	echo "docker stays stopped"
	sudo systemctl start docker; r=$(wait200 45) || fail "still away after docker started"
	echo "back after $r"; systemctl is-active -q alchemy-edge-follow || fail "the watcher did not come back with docker"
	# Started in the wrong order by hand, as on 31 Dec: api last.
	docker stop -t 5 alchemy-api-1 >/dev/null; docker start alchemy-api-1 >/dev/null
	r=$(wait200 45) || fail "still away after api started last"; echo "api started last: back after $r"
	# Undo leaves the stack alone.
	sudo systemctl disable --now alchemy-edge-follow; [ "$(code)" = 200 ] || fail "undo cut the API off"
	;;
release)
	# Polls the address through a release and prints the length of the gap.
	switch() {
		local s=0 e=0 t; ALCHEMY_TAG=$1 docker compose up -d >/dev/null 2>&1 &
		for t in $(seq 1 60); do
			if [ "$(code)" != 200 ]; then e=$(now); [ $s != 0 ] || s=$e; fi
			sleep 0.2
		done
		wait; [ "$(curl -s -m 2 $URL | cut -d' ' -f1)" = "$1" ] || fail "the new version does not answer"
		echo "release to $1: away $(((e - s) / 1000000)) ms"
	}
	echo "== without the watcher"; for t in b a b; do switch $t; done
	install_watcher
	echo "== with the watcher"; for t in a b a b a; do switch $t; visitor; done
	n=$(restarts); echo "the watcher restarted edge $n times"; [ "$n" = 0 ] || fail "the watcher touched edge in a release"
	;;
*) echo "unknown test $1"; exit 2 ;;
esac
sudo journalctl -u alchemy-edge-follow --no-pager | tail -20
echo "ok: $1"
