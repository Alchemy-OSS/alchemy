#!/bin/sh
# Alchemy #67: switch the stack to alchemy-platform:<tag> with no gap behind the host proxy.
# 1. Standby copies of api, web and docs start with the new image on 18171-18173.
# 2. Once they answer, the main services are recreated; meanwhile the host proxy
#    (upstreams in sites-available/alchemy.titan.tf) falls back to the standbys.
# 3. Once the main services answer again, the standbys are removed.
# A standby that does not come up only means the old gap; the switch goes on.
set -u
cd /etc/dokploy/alchemy
TAG=$1
STANDBYS="api-standby edge-standby web-standby docs-standby"
ok() { i=0; while [ "$i" -lt "$2" ]; do curl -fsS -o /dev/null -m 4 "$1" && return 0; i=$((i + 2)); sleep 2; done; echo "no answer from $1 in $2 s"; return 1; }
SB=1
# An image without API_STANDBY support would run a second full API (jobs, agents): no standbys then.
docker run --rm --network none --entrypoint grep "alchemy-platform:$TAG" -q API_STANDBY /app/apps/server/src/index.ts 2>/dev/null || { SB=0; echo "image $TAG has no API standby mode; switching with a short gap"; }
[ $SB = 0 ] || ALCHEMY_TAG=$TAG docker compose --profile standby up -d $STANDBYS 2>&1 | tail -4 || SB=0
if [ $SB = 1 ]; then
	{ ok http://127.0.0.1:18171/health 120 && ok http://127.0.0.1:18172/robots.txt 120 && ok http://127.0.0.1:18173/docs 120; } && echo "standbys answer" || echo "WARNING: standbys not ready; switching with a short gap"
fi
# Keep the logs of the containers this switch replaces: 7 days, root only (Alchemy-OSS/alchemy#155, Infra 3).
# Trouble here never stops a switch.
(
	umask 077
	L=/var/log/alchemy-releases
	mkdir -p $L || exit 0
	for s in api edge web docs; do timeout 20 docker logs -t "alchemy-$s-1" 2>&1 | gzip > "$L/$s-$(date -u +%Y%m%dT%H%M%SZ)-until-$TAG.log.gz"; done
	find $L -name '*.log.gz' -mtime +6 -delete
) < /dev/null > /dev/null 2>&1 || :
echo "ALCHEMY_TAG=$TAG" > .env
docker compose up -d 2>&1 | tail -6
RC=0
ok http://127.0.0.1:18111/health 180 || RC=1
ok http://127.0.0.1:18112/robots.txt 180 || RC=1
ok http://127.0.0.1:18113/docs 180 || RC=1
docker compose --profile standby rm -sf $STANDBYS >/dev/null 2>&1 || true
echo "standbys removed; main services $( [ $RC = 0 ] && echo answer || echo 'NOT all answering' )"
exit $RC
