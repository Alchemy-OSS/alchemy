#!/usr/bin/env bash
# Tests edge-follow on a throwaway machine set up like the live one. NEVER on a real server: it stops and kills docker.
#   run.sh <api-alone|api-crash|docker-restart|docker-crash|docker-stop|release|rollback>
# switch.sh, edge.conf and docker-compose.yml are copies of the live files (31 Dec 2026).
set -uo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] || { echo "only on a throwaway GitHub runner"; exit 2; }
cd "$(dirname "$0")"
R=/etc/dokploy/alchemy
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
fail() {
	echo "::error::$*"; docker ps -a
	sudo journalctl -u docker --no-pager | grep -iE "alchemy|limit|restart|fail" | tail -15
	sudo journalctl -u alchemy-edge-follow --no-pager | tail -30
	exit 1
}
restarts() { sudo journalctl -u alchemy-edge-follow --no-pager | grep -c 'restarting edge'; }
net() { sudo readlink "/proc/$(docker inspect -f '{{.State.Pid}}' "$1")/ns/net"; }
visitor() { [ "$(curl -s -m 2 -H 'X-Forwarded-For: 203.0.113.7' $URL | cut -d' ' -f2)" = 203.0.113.7 ] || fail "the API does not see the visitor address"; }
install_watcher() {
	sudo install -m 755 ../edge-follow.sh $R/edge-follow.sh
	sudo install -m 644 ../alchemy-edge-follow.service /etc/systemd/system/
	sudo systemctl daemon-reload && sudo systemctl enable --now alchemy-edge-follow 2>/dev/null
	sleep 3; systemctl is-active -q alchemy-edge-follow || fail "the watcher does not run"
}

api_alone() { docker restart alchemy-api-1 >/dev/null; }
# A crash: the process dies by itself, so docker's restart policy starts the container again.
api_crash() { sudo kill -9 "$(docker inspect -f '{{.State.Pid}}' alchemy-api-1)"; sleep 1; }
# docker.service allows 3 starts a minute; reset-failed clears that count, so the test can restart it more often.
docker_restart() { sudo systemctl reset-failed docker; sudo systemctl restart docker || fail "docker does not start"; }
# After a crash of docker itself, docker may leave api stopped. The watcher cannot help there, so the test starts api
# (as a person would) and checks that edge follows.
docker_crash() {
	sudo systemctl reset-failed docker; sudo kill -9 "$(cat /run/docker.pid)"
	for _ in $(seq 1 50); do docker info >/dev/null 2>&1 && break; sleep 0.3; done
	sleep 3; echo "after the crash: api $(docker inspect -f '{{.State.Status}}' alchemy-api-1), edge $(docker inspect -f '{{.State.Status}}' alchemy-edge-1)"
	docker start alchemy-api-1 >/dev/null
}

setup() {
	# Docker and Compose in the live versions.
	. /etc/os-release
	sudo install -m 0755 -d /etc/apt/keyrings
	sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
	echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $VERSION_CODENAME stable" | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
	sudo apt-get update -qq
	local d c
	d=$(apt-cache madison docker-ce | awk '{print $3}' | grep -m1 ":$DOCKER-") && c=$(apt-cache madison docker-compose-plugin | awk '{print $3}' | grep -m1 "^$COMPOSE-") || { echo "::error::no docker $DOCKER or compose $COMPOSE for $VERSION_CODENAME"; exit 1; }
	sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --allow-downgrades "docker-ce=$d" "docker-ce-cli=$d" "docker-compose-plugin=$c" nginx >/tmp/apt.log 2>&1 || { tail -20 /tmp/apt.log; exit 1; }
	sudo systemctl reset-failed docker; sudo systemctl restart docker

	sudo mkdir -p $R/secrets $R/mongo-init; sudo chown -R "$USER" $R
	cp docker-compose.yml edge.conf switch.sh $R/
	printf 'MONGO_INITDB_ROOT_USERNAME=test\nMONGO_INITDB_ROOT_PASSWORD=test\n' > $R/secrets/mongo.env
	echo MADE_UP=1 | tee $R/secrets/api.env > $R/secrets/polar-live.env
	echo ALCHEMY_TAG=a > $R/.env
	docker pull -q "nginx:$EDGE_NGINX" >/dev/null && docker tag "nginx:$EDGE_NGINX" nginx:stable-alpine || exit 1
	docker build -q --build-arg TAG=a -t alchemy-platform:a . >/dev/null && docker build -q --build-arg TAG=b -t alchemy-platform:b . >/dev/null || exit 1
	sudo cp host-nginx.conf /etc/nginx/conf.d/alchemy.conf; sudo nginx -t -q && sudo systemctl restart nginx || exit 1
	(cd $R && docker compose up -d 2>&1 | tail -2)
	wait200 60 || fail "the stack does not start"
	visitor
	echo "docker $(docker version -f '{{.Server.Version}}'), compose $(docker compose version --short), $(systemctl --version | head -1), host $(nginx -v 2>&1), edge $(docker exec alchemy-edge-1 nginx -v 2>&1), $PRETTY_NAME"
}

# Asks the address that visitors use (host proxy, port 80) all the time until the file $1 is gone.
poll() {
	local n=0 bad=0 slow=0 out
	while [ -e "$1" ]; do
		out=$(curl -s -o /dev/null -m 10 -H 'Host: alchemy-api.test' -w '%{http_code} %{time_total}' http://127.0.0.1/health || true)
		n=$((n + 1)); [ "${out%% *}" = 200 ] || { bad=$((bad + 1)); echo "  answer ${out%% *} at $(date +%T.%N | cut -c1-12)"; }
		slow=$(printf '%s\n%s\n' "$slow" "${out##* }" | sort -g | tail -1)
		sleep 0.05
	done
	echo "  $n requests, $bad failed, slowest $slow s"
}
switch() { # switch <how> <tag>
	local f; f=$(mktemp); poll "$f" & local p=$!
	echo "$1 to $2"
	if [ "$1" = release ]; then
		sudo sh $R/switch.sh "$2" 2>&1 | grep -E 'standbys|WARNING|no answer|gap' | sed 's/^/  /'
	else
		echo "ALCHEMY_TAG=$2" | sudo tee $R/.env >/dev/null; (cd $R && docker compose up -d >/dev/null 2>&1); wait200 60 >/dev/null || fail "no answer after the rollback"
	fi
	sleep 3; rm "$f"; wait $p
	[ "$(curl -s -m 2 $URL | cut -d' ' -f1,3)" = "$2 main" ] || fail "the new version does not answer"
	[ "$(net alchemy-edge-1)" = "$(net alchemy-api-1)" ] || fail "edge is not on the network of api"
	[ -z "$(docker ps -aq --filter name=standby)" ] || fail "a standby copy was left behind"
	visitor
}

setup
case "$1" in
api-alone | api-crash | docker-restart | docker-crash)
	do=${1//-/_}
	echo "== without the watcher"
	broken=0
	for i in 1 2 3; do
		$do; r=$(wait200 20); echo "$1 $i: $r"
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
	for i in 1 2 3; do
		docker stop -t 5 alchemy-api-1 >/dev/null; docker start alchemy-api-1 >/dev/null
		r=$(wait200 45) || fail "still away after api started last"; echo "api started last $i: back after $r"
	done
	# Undo leaves the stack alone.
	sudo systemctl disable --now alchemy-edge-follow 2>/dev/null; [ "$(code)" = 200 ] || fail "undo cut the API off"
	echo "undo: the API still answers"
	;;
release | rollback)
	echo "== without the watcher"; for t in b a; do switch "$1" $t; done
	install_watcher
	echo "== with the watcher"; for t in b a b; do switch "$1" $t; done
	n=$(restarts); echo "the watcher restarted edge $n times"; [ "$n" = 0 ] || fail "the watcher touched edge in a $1"
	# After a release the watcher must know the new containers.
	api_alone; r=$(wait200 45) || fail "still away: the watcher lost the new api container"
	echo "api restarted alone after the $1: back after $r"
	;;
*) echo "unknown test $1"; exit 2 ;;
esac
sudo journalctl -u alchemy-edge-follow --no-pager | tail -8
echo "ok: $1"
